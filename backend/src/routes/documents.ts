import express from 'express';
import { z } from 'zod';
import prisma from '../config/db';
import { protect, requirePermission, AuthRequest } from '../middleware/authMiddleware';
import { createActivity } from './activity';
import { canWriteFolder } from '../utils/fileAccess';

const router = express.Router();

const settingsSchema = z.object({
  font: z.enum(['sans', 'serif', 'mono']),
  size: z.enum(['sm', 'md', 'lg']),
  width: z.enum(['normal', 'wide', 'full']),
  locked: z.boolean(),
  coverY: z.number().min(0).max(100),
  view: z.enum(['page', 'web']),
  pageSize: z.enum(['a4', 'letter']),
  orientation: z.enum(['portrait', 'landscape']),
  margins: z.enum(['normal', 'narrow', 'moderate', 'wide']),
  zoom: z.number().min(25).max(300),
}).partial();

const createSchema = z.object({
  title: z.string().min(1).max(240).optional(),
  folderId: z.string().uuid().nullable().optional(),
  content: z.any().optional(),
  icon: z.string().max(40).nullable().optional(),
  coverUrl: z.string().max(1000).nullable().optional(),
  tags: z.array(z.string().min(1).max(40)).max(20).optional(),
  settings: settingsSchema.optional(),
});

/** A document may only be placed in a Drive folder the user can write to (and that is not in the trash). */
async function folderOk(user: any, folderId: string | null | undefined) {
  if (!folderId) return true;
  const f = await prisma.folder.findUnique({ where: { id: folderId } });
  return !!f && (await canWriteFolder(user, folderId));
}

const updateSchema = z.object({
  title: z.string().min(1).max(240).optional(),
  folderId: z.string().uuid().nullable().optional(),
  content: z.any().optional(),
  saveVersion: z.boolean().optional(),
  icon: z.string().max(40).nullable().optional(),
  coverUrl: z.string().max(1000).nullable().optional(),
  description: z.string().max(500).optional(),
  tags: z.array(z.string().min(1).max(40)).max(20).optional(),
  starred: z.boolean().optional(),
  settings: settingsSchema.optional(),
});

/**
 * Server-owned metadata lives in `content.__*` (ACL, comments, suggestions). Clients may
 * never write it through a content update: incoming `__*` keys are dropped and the stored
 * ones are carried over. (Previously every autosave wiped sharing/comments, and an editor
 * could grant themselves full access by sending their own `__acl`.)
 */
const META = (c: any) => (c && typeof c === 'object' && !Array.isArray(c) ? Object.fromEntries(Object.entries(c).filter(([k]) => k.startsWith('__'))) : {});
const BODY = (c: any) => (c && typeof c === 'object' && !Array.isArray(c) ? Object.fromEntries(Object.entries(c).filter(([k]) => !k.startsWith('__'))) : c);
const mergeContent = (incoming: any, existing: any) => ({ ...BODY(incoming), ...META(existing) });
const VERSION_EVERY_MS = 10 * 60 * 1000;

const commentSchema = z.object({ text: z.string().min(1).max(5000), parentId: z.string().optional() });
const suggestionSchema = z.object({
  range: z.any().optional(),
  originalText: z.string().optional(),
  suggestedText: z.string().optional(),
  reason: z.string().optional(),
});
const accessSchema = z.object({
  targetUserId: z.string().uuid().optional(),
  targetUsername: z.string().min(1).optional(),
  permission: z.enum(['read', 'edit', 'review', 'full']),
});

type AclPermission = 'read' | 'edit' | 'review' | 'full';
type AclEntry = { userId: string; permission: AclPermission; addedAt?: string; addedBy?: string };

const level: Record<AclPermission, number> = { read: 1, edit: 2, review: 3, full: 4 };

const readAcl = (content: any): AclEntry[] => {
  const acl = (content && typeof content === 'object' ? (content as any).__acl : null) || [];
  if (!Array.isArray(acl)) return [];
  return acl.filter((a) => a && typeof a.userId === 'string' && typeof a.permission === 'string');
};

export const hasDocAccess = (req: AuthRequest, doc: { ownerId: string; content: any }, need: AclPermission = 'read') => {
  if (req.user.isAdmin || req.user.id === doc.ownerId) return true;
  const ownPermission = readAcl(doc.content).find((a) => a.userId === req.user.id)?.permission as AclPermission | undefined;
  if (!ownPermission) return false;
  return level[ownPermission] >= level[need];
};

const canAccess = (req: AuthRequest, doc: { ownerId: string; content: any }) => hasDocAccess(req, doc, 'read');
const plainText = (node: any): string => {
  const out: string[] = [];
  const walk = (n: any) => {
    if (!n || typeof n !== 'object') return;
    if (typeof n.text === 'string') out.push(n.text);
    if (Array.isArray(n.content)) n.content.forEach(walk);
    if (n.type === 'paragraph' || n.type === 'heading') out.push(' ');
  };
  walk(node);
  return out.join('').replace(/\s+/g, ' ').trim();
};
const randomId = (prefix: string) => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

router.get('/', protect, requirePermission('view_documents'), async (req: AuthRequest, res, next) => {
  try {
    const q = String(req.query.q || '').trim();
    const folderId = req.query.folderId;
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(500, Math.max(1, Number(req.query.limit || 200)));
    const whereBase: any = {};
    if (folderId === 'null') whereBase.folderId = null;
    else if (typeof folderId === 'string' && folderId.length > 0) whereBase.folderId = folderId;
    if (q.length >= 2) whereBase.OR = [{ title: { contains: q, mode: 'insensitive' } }, { tags: { has: q.replace(/^#/, '') } }];

    const [owned, others] = await Promise.all([
      prisma.document.findMany({
        where: { ...whereBase, ownerId: req.user.id },
        orderBy: { updatedAt: 'desc' },
        include: {
          owner: { select: { id: true, username: true, displayName: true } },
          lastModifiedBy: { select: { id: true, username: true, displayName: true } },
          folder: { select: { id: true, name: true } },
        },
      }),
      prisma.document.findMany({
        where: { ...whereBase, NOT: { ownerId: req.user.id } },
        orderBy: { updatedAt: 'desc' },
        take: 300,
        include: {
          owner: { select: { id: true, username: true, displayName: true } },
          lastModifiedBy: { select: { id: true, username: true, displayName: true } },
          folder: { select: { id: true, name: true } },
        },
      }),
    ]);

    const shared = others.filter((doc) => hasDocAccess(req, doc as any, 'read'));
    const merged = [...owned, ...shared].sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
    const total = merged.length;
    // Light summaries: the list never ships document bodies or server metadata (ACL, comments)
    const data = merged.slice((page - 1) * limit, page * limit).map((d: any) => {
      const c = (d.content || {}) as any;
      const comments = Array.isArray(c.__comments) ? c.__comments : [];
      const suggestions = Array.isArray(c.__suggestions) ? c.__suggestions : [];
      const text = plainText(c);
      return {
        id: d.id, title: d.title, icon: d.icon ?? null, coverUrl: d.coverUrl ?? null, settings: d.settings ?? {}, tags: d.tags || [], starred: !!d.starred,
        createdAt: d.createdAt, updatedAt: d.updatedAt, owner: d.owner, lastModifiedBy: d.lastModifiedBy, folder: d.folder,
        mine: d.ownerId === req.user.id, folderId: d.folderId ?? null,
        commentsCount: comments.filter((x: any) => !x?.resolved).length,
        suggestionsCount: suggestions.filter((x: any) => !x?.status || x.status === 'pending').length,
        excerpt: text.slice(0, 180),
        words: (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length,
      };
    });
    res.json({ data, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (err) {
    next(err);
  }
});

router.post('/', protect, requirePermission('create_documents'), async (req: AuthRequest, res, next) => {
  try {
    const { title, folderId, content, icon, tags, coverUrl, settings } = createSchema.parse(req.body);
    if (!(await folderOk(req.user, folderId))) return res.status(403).json({ message: 'You cannot save documents in that folder' });
    const doc = await prisma.document.create({
      data: {
        title: title || 'Untitled document',
        folderId: folderId ?? null,
        // Templates send a body; server metadata (__acl…) is never taken from the client
        content: { ...(content && typeof content === 'object' && !Array.isArray(content) ? BODY(content) : { type: 'doc', content: [{ type: 'paragraph' }] }), __comments: [], __suggestions: [] },
        icon: icon ?? null,
        coverUrl: coverUrl ?? null,
        tags: tags ?? [],
        settings: (settings ?? {}) as any,
        ownerId: req.user.id,
        lastModifiedById: req.user.id,
      } as any,
    });
    await createActivity(req.user.id, 'document', 'create', doc.id, 'document', doc.title);
    res.status(201).json(doc);
  } catch (error: any) {
    if (error instanceof z.ZodError) return res.status(400).json({ errors: (error as any).errors });
    next(error);
  }
});

// Duplicate: copies the body and appearance (not sharing, comments or history)
router.post('/:id/duplicate', protect, requirePermission('create_documents'), async (req: AuthRequest, res, next) => {
  try {
    const src = await prisma.document.findUnique({ where: { id: String(req.params.id) } });
    if (!src) return res.status(404).json({ message: 'Document not found' });
    if (!canAccess(req, src as any)) return res.status(403).json({ message: 'Not authorized' });
    const folderId = src.folderId && (await folderOk(req.user, src.folderId)) ? src.folderId : null;
    const doc = await prisma.document.create({
      data: {
        title: `${src.title} (copia)`.slice(0, 240), folderId, ownerId: req.user.id, lastModifiedById: req.user.id,
        content: { ...BODY(src.content), __comments: [], __suggestions: [] } as any,
        icon: src.icon, coverUrl: src.coverUrl, tags: src.tags, settings: ((src as any).settings || {}) as any,
      } as any,
    });
    await createActivity(req.user.id, 'document', 'create', doc.id, 'document', doc.title);
    res.status(201).json(doc);
  } catch (err) { next(err); }
});

// Import a SHAKES document file (.sdoc, see docs): {format:"shakes-doc", version:1, title, content, ...}
const sdocSchema = z.object({
  format: z.literal('shakes-doc'),
  version: z.literal(1),
  title: z.string().min(1).max(240),
  icon: z.string().max(40).nullable().optional(),
  coverUrl: z.string().max(1000).nullable().optional(),
  tags: z.array(z.string().min(1).max(40)).max(20).optional(),
  settings: settingsSchema.optional(),
  content: z.object({ type: z.literal('doc'), content: z.array(z.any()).optional() }).passthrough(),
});
router.post('/import', protect, requirePermission('create_documents'), express.json({ limit: '10mb' }), async (req: AuthRequest, res, next) => {
  try {
    const { sdoc, folderId } = z.object({ sdoc: sdocSchema, folderId: z.string().uuid().nullable().optional() }).parse(req.body);
    if (!(await folderOk(req.user, folderId))) return res.status(403).json({ message: 'You cannot save documents in that folder' });
    const cover = sdoc.coverUrl && /^(gradient:\d+|cover:[a-z]+|https?:\/\/)/.test(sdoc.coverUrl) ? sdoc.coverUrl : null;
    const doc = await prisma.document.create({
      data: {
        title: sdoc.title, folderId: folderId ?? null, ownerId: req.user.id, lastModifiedById: req.user.id,
        content: { ...BODY(sdoc.content), __comments: [], __suggestions: [] } as any,
        icon: sdoc.icon ?? null, coverUrl: cover, tags: sdoc.tags ?? [], settings: (sdoc.settings ?? {}) as any,
      } as any,
    });
    await createActivity(req.user.id, 'document', 'create', doc.id, 'document', doc.title);
    res.status(201).json(doc);
  } catch (error: any) {
    if (error instanceof z.ZodError) return res.status(400).json({ message: 'Not a valid SHAKES document (.sdoc)' });
    next(error);
  }
});

router.get('/:id', protect, requirePermission('view_documents'), async (req: AuthRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const doc = await prisma.document.findUnique({ where: { id } });
    if (!doc) return res.status(404).json({ message: 'Document not found' });
    if (!canAccess(req, doc as any)) return res.status(403).json({ message: 'Not authorized' });
    res.json(doc);
  } catch (err) {
    next(err);
  }
});

router.put('/:id', protect, requirePermission('edit_documents'), async (req: AuthRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const payload = updateSchema.parse(req.body);
    const existing = await prisma.document.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ message: 'Document not found' });
    if (!hasDocAccess(req, existing as any, 'edit')) return res.status(403).json({ message: 'Not authorized' });
    if (payload.folderId !== undefined && payload.folderId !== existing.folderId && !(await folderOk(req.user, payload.folderId))) {
      return res.status(403).json({ message: 'You cannot move the document to that folder' });
    }
    // Snapshot on request, or at most every 10 minutes while editing (not on every keystroke)
    const changed = payload.content !== undefined || (payload.title !== undefined && payload.title !== existing.title);
    if (changed && !payload.saveVersion) {
      // Automatic history: keep the previous state at most every 10 minutes
      const last = await prisma.documentVersion.findFirst({ where: { documentId: existing.id }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
      if (!last || Date.now() - last.createdAt.getTime() > VERSION_EVERY_MS) {
        await prisma.documentVersion.create({ data: { documentId: existing.id, title: existing.title, content: existing.content as any } });
      }
    }
    const updated = await prisma.document.update({
      where: { id: existing.id },
      data: {
        title: payload.title,
        folderId: payload.folderId,
        content: payload.content !== undefined ? (mergeContent(payload.content, existing.content) as any) : undefined,
        icon: payload.icon,
        coverUrl: payload.coverUrl,
        description: payload.description,
        tags: payload.tags,
        starred: payload.starred,
        settings: payload.settings ? ({ ...((existing as any).settings || {}), ...payload.settings } as any) : undefined,
        lastModifiedById: req.user.id,
      } as any,
    });
    // "Save version" captures the state the user is looking at (after this update)
    if (payload.saveVersion) {
      await prisma.documentVersion.create({ data: { documentId: updated.id, title: updated.title, content: updated.content as any } });
    }
    // One activity entry per editing session, not per autosave
    const recent = Date.now() - existing.updatedAt.getTime() < VERSION_EVERY_MS && existing.lastModifiedById === req.user.id;
    if (!recent || payload.saveVersion) await createActivity(req.user.id, 'document', 'edit', updated.id, 'document', updated.title);
    res.json(updated);
  } catch (error: any) {
    if (error instanceof z.ZodError) return res.status(400).json({ errors: (error as any).errors });
    next(error);
  }
});

router.delete('/:id', protect, requirePermission('delete_documents'), async (req: AuthRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const existing = await prisma.document.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ message: 'Document not found' });
    if (!hasDocAccess(req, existing as any, 'full')) return res.status(403).json({ message: 'Not authorized' });
    await prisma.document.delete({ where: { id: existing.id } });
    await createActivity(req.user.id, 'document', 'delete', existing.id, 'document', existing.title);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/versions', protect, requirePermission('view_documents'), async (req: AuthRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const doc = await prisma.document.findUnique({ where: { id } });
    if (!doc) return res.status(404).json({ message: 'Document not found' });
    if (!canAccess(req, doc as any)) return res.status(403).json({ message: 'Not authorized' });
    const versions = await prisma.documentVersion.findMany({ where: { documentId: doc.id }, orderBy: { createdAt: 'desc' }, take: 100 });
    res.json({ versions });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/restore/:versionId', protect, requirePermission('edit_documents'), async (req: AuthRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const versionId = String(req.params.versionId);
    const doc = await prisma.document.findUnique({ where: { id } });
    if (!doc) return res.status(404).json({ message: 'Document not found' });
    if (!hasDocAccess(req, doc as any, 'edit')) return res.status(403).json({ message: 'Not authorized' });
    const version = await prisma.documentVersion.findUnique({ where: { id: versionId } });
    if (!version || version.documentId !== doc.id) return res.status(404).json({ message: 'Version not found' });
    await prisma.documentVersion.create({ data: { documentId: doc.id, title: doc.title, content: doc.content as any } });
    const updated = await prisma.document.update({
      where: { id: doc.id },
      // Restore text and title only; current sharing/comments stay as they are
      data: { title: version.title, content: mergeContent(version.content, doc.content) as any, lastModifiedById: req.user.id },
    });
    await createActivity(req.user.id, 'document', 'restore', updated.id, 'document', updated.title);
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/comments', protect, requirePermission('comment_documents'), async (req: AuthRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const { text, parentId } = commentSchema.parse(req.body);
    const doc = await prisma.document.findUnique({ where: { id } });
    if (!doc) return res.status(404).json({ message: 'Document not found' });
    if (!hasDocAccess(req, doc as any, 'edit')) return res.status(403).json({ message: 'Not authorized' });
    const content = (doc.content || {}) as Record<string, any>;
    const comments = Array.isArray(content.__comments) ? content.__comments : [];
    const comment = {
      id: randomId('c'),
      parentId: parentId || null,
      text,
      resolved: false,
      createdAt: new Date().toISOString(),
      createdBy: { id: req.user.id, username: req.user.username, displayName: req.user.displayName },
    };
    const updated = await prisma.document.update({
      where: { id: doc.id },
      data: { content: { ...content, __comments: [...comments, comment] } as any, lastModifiedById: req.user.id },
    });
    res.json({ comments: (updated.content as any).__comments || [] });
  } catch (error: any) {
    if (error instanceof z.ZodError) return res.status(400).json({ errors: (error as any).errors });
    next(error);
  }
});

router.patch('/:id/comments/:commentId/resolve', protect, requirePermission('comment_documents'), async (req: AuthRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const commentId = String(req.params.commentId);
    const doc = await prisma.document.findUnique({ where: { id } });
    if (!doc) return res.status(404).json({ message: 'Document not found' });
    if (!hasDocAccess(req, doc as any, 'review')) return res.status(403).json({ message: 'Not authorized' });
    const content = (doc.content || {}) as Record<string, any>;
    const comments = Array.isArray(content.__comments) ? content.__comments : [];
    const updatedComments = comments.map((c: any) =>
      c.id === commentId ? { ...c, resolved: true, resolvedBy: req.user.id, resolvedAt: new Date().toISOString() } : c
    );
    const updated = await prisma.document.update({
      where: { id: doc.id },
      data: { content: { ...content, __comments: updatedComments } as any, lastModifiedById: req.user.id },
    });
    res.json({ comments: (updated.content as any).__comments || [] });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/suggestions', protect, requirePermission('review_documents'), async (req: AuthRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const payload = suggestionSchema.parse(req.body);
    const doc = await prisma.document.findUnique({ where: { id } });
    if (!doc) return res.status(404).json({ message: 'Document not found' });
    if (!hasDocAccess(req, doc as any, 'review')) return res.status(403).json({ message: 'Not authorized' });
    const content = (doc.content || {}) as Record<string, any>;
    const suggestions = Array.isArray(content.__suggestions) ? content.__suggestions : [];
    const suggestion = {
      id: randomId('s'),
      ...payload,
      status: 'pending',
      createdAt: new Date().toISOString(),
      createdBy: { id: req.user.id, username: req.user.username, displayName: req.user.displayName },
    };
    const updated = await prisma.document.update({
      where: { id: doc.id },
      data: { content: { ...content, __suggestions: [...suggestions, suggestion] } as any, lastModifiedById: req.user.id },
    });
    res.json({ suggestions: (updated.content as any).__suggestions || [] });
  } catch (error: any) {
    if (error instanceof z.ZodError) return res.status(400).json({ errors: (error as any).errors });
    next(error);
  }
});

router.patch('/:id/suggestions/:suggestionId', protect, requirePermission('review_documents'), async (req: AuthRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const suggestionId = String(req.params.suggestionId);
    const action = String(req.body?.action || '');
    if (!['accept', 'reject'].includes(action)) return res.status(400).json({ message: 'Invalid action' });
    const doc = await prisma.document.findUnique({ where: { id } });
    if (!doc) return res.status(404).json({ message: 'Document not found' });
    if (!hasDocAccess(req, doc as any, 'review')) return res.status(403).json({ message: 'Not authorized' });
    const content = (doc.content || {}) as Record<string, any>;
    const suggestions = Array.isArray(content.__suggestions) ? content.__suggestions : [];
    const updatedSuggestions = suggestions.map((s: any) =>
      s.id === suggestionId
        ? { ...s, status: action === 'accept' ? 'accepted' : 'rejected', reviewedBy: req.user.id, reviewedAt: new Date().toISOString() }
        : s
    );
    const updated = await prisma.document.update({
      where: { id: doc.id },
      data: { content: { ...content, __suggestions: updatedSuggestions } as any, lastModifiedById: req.user.id },
    });
    res.json({ suggestions: (updated.content as any).__suggestions || [] });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/access', protect, requirePermission('view_documents'), async (req: AuthRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const doc = await prisma.document.findUnique({ where: { id } });
    if (!doc) return res.status(404).json({ message: 'Document not found' });
    if (!canAccess(req, doc as any)) return res.status(403).json({ message: 'Not authorized' });
    const acl = readAcl(doc.content);
    const users = await prisma.user.findMany({
      where: { id: { in: acl.map((a) => a.userId) } },
      select: { id: true, username: true, displayName: true },
    });
    const byId = new Map(users.map((u) => [u.id, u]));
    res.json({
      access: acl.map((a) => ({
        ...a,
        user: byId.get(a.userId) || null,
      })),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/access', protect, requirePermission('share_documents'), async (req: AuthRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const { targetUserId, targetUsername, permission } = accessSchema.parse(req.body);
    const doc = await prisma.document.findUnique({ where: { id } });
    if (!doc) return res.status(404).json({ message: 'Document not found' });
    if (!(req.user.isAdmin || req.user.id === doc.ownerId || hasDocAccess(req, doc as any, 'full'))) {
      return res.status(403).json({ message: 'Not authorized' });
    }
    const target = targetUserId
      ? await prisma.user.findUnique({ where: { id: targetUserId } })
      : await prisma.user.findFirst({ where: { username: targetUsername } });
    if (!target || !target.isActive) return res.status(404).json({ message: 'Target user not found' });
    if (target.id === doc.ownerId) return res.status(400).json({ message: 'Owner already has full access' });

    const content = (doc.content || {}) as Record<string, any>;
    const acl = readAcl(content).filter((a) => a.userId !== target.id);
    const updatedAcl: AclEntry[] = [...acl, { userId: target.id, permission, addedAt: new Date().toISOString(), addedBy: req.user.id }];
    await prisma.document.update({
      where: { id: doc.id },
      data: { content: { ...content, __acl: updatedAcl } as any, lastModifiedById: req.user.id },
    });
    res.json({ success: true });
  } catch (error: any) {
    if (error instanceof z.ZodError) return res.status(400).json({ errors: (error as any).errors });
    next(error);
  }
});

router.delete('/:id/access/:userId', protect, requirePermission('share_documents'), async (req: AuthRequest, res, next) => {
  try {
    const id = String(req.params.id);
    const userId = String(req.params.userId);
    const doc = await prisma.document.findUnique({ where: { id } });
    if (!doc) return res.status(404).json({ message: 'Document not found' });
    if (!(req.user.isAdmin || req.user.id === doc.ownerId || hasDocAccess(req, doc as any, 'full'))) {
      return res.status(403).json({ message: 'Not authorized' });
    }
    const content = (doc.content || {}) as Record<string, any>;
    const acl = readAcl(content).filter((a) => a.userId !== userId);
    await prisma.document.update({
      where: { id: doc.id },
      data: { content: { ...content, __acl: acl } as any, lastModifiedById: req.user.id },
    });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

export default router;
