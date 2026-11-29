import express from 'express';
import prisma from '../config/db';
import { protect, AuthRequest } from '../middleware/authMiddleware';
import { hasDocAccess } from './documents';

const router = express.Router();

const has = (req: AuthRequest, perm: string) => !!req.user.isAdmin || (req.user.permissions || []).includes(perm);
const ownerSelect = { select: { id: true, username: true, displayName: true, avatar: true } };

// @route   GET /api/search?q=
// @desc    Global search (files, folders, documents, notes, events) — every result type is
//          scoped to what the caller may see; nothing from other users leaks by name.
// @access  Private
router.get('/', protect, async (req: AuthRequest, res, next) => {
    try {
        const query = String(req.query.q || '').trim().slice(0, 100);
        if (query.length < 1) {
            return res.json({ files: [], folders: [], documents: [], notes: [], calendarEvents: [] });
        }
        const contains = { contains: query, mode: 'insensitive' as const };
        const workspace = has(req, 'view_workspace_files');
        const canFiles = has(req, 'view_files') || workspace;

        // Files shared with the user directly or through one of their roles
        const roleIds = workspace || !canFiles ? [] : (await prisma.userRole.findMany({ where: { userId: req.user.id }, select: { roleId: true } })).map(r => r.roleId);
        const fileScope = workspace ? {} : {
            OR: [
                { ownerId: req.user.id },
                { shares: { some: { OR: [{ userId: req.user.id }, { roleId: { in: roleIds } }] } } },
            ],
        };

        const [files, folders, notes, calendarEvents, ownDocs, otherDocs] = await Promise.all([
            canFiles ? prisma.file.findMany({
                where: { AND: [{ originalName: contains }, fileScope] },
                include: { folder: { select: { id: true, name: true } }, owner: ownerSelect },
                take: 10,
                orderBy: { createdAt: 'desc' },
            }) : [],
            canFiles ? prisma.folder.findMany({
                where: { name: contains, ...(workspace ? {} : { ownerId: req.user.id }) },
                include: { parent: { select: { id: true, name: true } }, owner: ownerSelect },
                take: 10,
                orderBy: { createdAt: 'desc' },
            }) : [],
            has(req, 'view_notes') ? prisma.note.findMany({
                where: {
                    AND: [
                        { OR: [{ scope: 'workspace' }, { scope: 'private', ownerId: req.user.id }] },
                        { OR: [{ title: contains }, { content: contains }] },
                    ],
                },
                include: { owner: ownerSelect },
                take: 10,
                orderBy: { updatedAt: 'desc' },
            }) : [],
            // The calendar is shared within the instance (same rule as /api/calendar)
            has(req, 'view_calendar') ? prisma.calendarEvent.findMany({
                where: { OR: [{ title: contains }, { description: contains }] },
                include: { owner: ownerSelect },
                take: 10,
                orderBy: { startDate: 'asc' },
            }) : [],
            has(req, 'view_documents') ? prisma.document.findMany({
                where: { title: contains, ownerId: req.user.id },
                select: { id: true, title: true, updatedAt: true, ownerId: true, content: true },
                take: 10,
                orderBy: { updatedAt: 'desc' },
            }) : [],
            has(req, 'view_documents') ? prisma.document.findMany({
                where: { title: contains, NOT: { ownerId: req.user.id } },
                select: { id: true, title: true, updatedAt: true, ownerId: true, content: true },
                take: 50,
                orderBy: { updatedAt: 'desc' },
            }) : [],
        ]);

        const documents = [...ownDocs, ...otherDocs.filter(d => hasDocAccess(req, d as any, 'read'))]
            .slice(0, 10)
            .map(({ content: _c, ...d }) => d);

        res.json({
            files: files.map((f: any) => ({ ...f, size: f.size.toString(), type: 'file' })),
            folders: folders.map((f: any) => ({ ...f, type: 'folder' })),
            documents: documents.map(d => ({ ...d, type: 'document' })),
            notes: notes.map((n: any) => ({ ...n, type: 'note' })),
            calendarEvents: calendarEvents.map((e: any) => ({ ...e, type: 'calendar' })),
        });
    } catch (err) {
        next(err);
    }
});

export default router;
