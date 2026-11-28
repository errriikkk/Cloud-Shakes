import { describe, it, expect } from 'vitest';
import {
    parseRange, inlineSafeMime, contentDisposition, issueLinkToken, verifyLinkToken,
    canModifyFile, safeObjectSuffix, sanitizeFilename,
} from '../src/utils/fileAccess';

describe('parseRange', () => {
    it('returns null without a header', () => expect(parseRange(undefined, 100)).toBeNull());
    it('parses closed and open ranges', () => {
        expect(parseRange('bytes=0-9', 100)).toEqual({ start: 0, end: 9 });
        expect(parseRange('bytes=90-', 100)).toEqual({ start: 90, end: 99 });
    });
    it('clamps the end to the file size', () => expect(parseRange('bytes=50-1000', 100)).toEqual({ start: 50, end: 99 }));
    it('supports suffix ranges', () => expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 }));
    it('rejects unsatisfiable or malformed ranges', () => {
        expect(parseRange('bytes=100-', 100)).toBe('invalid');
        expect(parseRange('bytes=9-3', 100)).toBe('invalid');
        expect(parseRange('bytes=abc', 100)).toBe('invalid');
        expect(parseRange('bytes=-', 100)).toBe('invalid');
        expect(parseRange('bytes=0-1,5-6', 100)).toBe('invalid');
    });
});

describe('inlineSafeMime', () => {
    it('downgrades active content to plain text', () => {
        for (const m of ['text/html', 'image/svg+xml', 'application/javascript', 'application/xhtml+xml', 'TEXT/HTML; charset=utf-8']) {
            expect(inlineSafeMime(m)).toBe('text/plain; charset=utf-8');
        }
    });
    it('keeps passive media types', () => {
        expect(inlineSafeMime('image/png')).toBe('image/png');
        expect(inlineSafeMime('video/mp4')).toBe('video/mp4');
        expect(inlineSafeMime('application/pdf')).toBe('application/pdf');
        expect(inlineSafeMime(undefined)).toBe('application/octet-stream');
    });
});

describe('contentDisposition', () => {
    it('encodes UTF-8 names and strips header-breaking characters', () => {
        const h = contentDisposition('attachment', 'informe "año" ñ.pdf');
        expect(h).toContain(`filename*=UTF-8''informe%20%22a%C3%B1o%22%20%C3%B1.pdf`);
        expect(h).not.toMatch(/filename="[^"]*"[^;]*"/);
    });
});

describe('link tokens', () => {
    const hash = '$argon2id$v=19$fakehash';
    it('accepts a fresh token for the same link and password', () => {
        const t = issueLinkToken('abc', hash);
        expect(verifyLinkToken(t, 'abc', hash)).toBe(true);
    });
    it('rejects other links, changed passwords, tampering and expiry', () => {
        const t = issueLinkToken('abc', hash);
        expect(verifyLinkToken(t, 'xyz', hash)).toBe(false);
        expect(verifyLinkToken(t, 'abc', hash + 'changed')).toBe(false);
        expect(verifyLinkToken(t.slice(0, -2) + 'AA', 'abc', hash)).toBe(false);
        expect(verifyLinkToken(issueLinkToken('abc', hash, -10), 'abc', hash)).toBe(false);
        expect(verifyLinkToken(undefined, 'abc', hash)).toBe(false);
    });
});

describe('canModifyFile', () => {
    const file = { id: 'f', ownerId: 'owner' };
    it('allows the owner and admins', () => {
        expect(canModifyFile({ id: 'owner' }, file, 'delete_files')).toBe(true);
        expect(canModifyFile({ id: 'x', isAdmin: true }, file, 'delete_files')).toBe(true);
    });
    it('does not let plain view_files users delete other people\'s files', () => {
        expect(canModifyFile({ id: 'x', permissions: ['view_files', 'delete_files'] }, file, 'delete_files')).toBe(false);
    });
    it('allows workspace managers that hold the specific permission', () => {
        expect(canModifyFile({ id: 'x', permissions: ['view_workspace_files', 'delete_files'] }, file, 'delete_files')).toBe(true);
    });
});

describe('filenames', () => {
    it('sanitises object keys', () => expect(safeObjectSuffix('../../etc/pass wd?.txt')).toBe('.._.._etc_pass_wd_.txt'));
    it('strips control chars and separators from display names', () => {
        expect(sanitizeFilename('a/b\\c\u0000d.txt')).toBe('a_b_c_d.txt');
        expect(sanitizeFilename('   ')).toBe('file');
    });
});
