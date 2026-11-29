import { describe, it, expect } from 'vitest';
import { Readable } from 'stream';
import { encryptStream, decryptStream } from '../src/services/backup/destinations';
import { cronMatches } from '../src/services/backup/engine';

async function collect(s: NodeJS.ReadableStream) {
    const out: Buffer[] = [];
    for await (const c of s as any) out.push(c as Buffer);
    return Buffer.concat(out);
}

describe('backup encryption', () => {
    it('round-trips data of any size, including empty', async () => {
        for (const size of [0, 1, 15, 16, 17, 100_000]) {
            const data = Buffer.alloc(size, 7);
            const enc = await collect(Readable.from([data]).pipe(encryptStream()));
            expect(enc.length).toBe(size + 4 + 12 + 16);
            const dec = await collect(Readable.from([enc]).pipe(decryptStream()));
            expect(dec.equals(data)).toBe(true);
        }
    });

    it('rejects tampered ciphertext', async () => {
        const enc = await collect(Readable.from([Buffer.from('secret data')]).pipe(encryptStream()));
        enc[enc.length - 20] ^= 1;
        await expect(collect(Readable.from([enc]).pipe(decryptStream()))).rejects.toThrow(/authentication/);
    });
});

describe('cronMatches', () => {
    const at = (iso: string) => new Date(iso);
    it('matches daily schedules', () => {
        expect(cronMatches('0 3 * * *', at('2026-11-29T03:00:00'))).toBe(true);
        expect(cronMatches('0 3 * * *', at('2026-11-29T03:01:00'))).toBe(false);
    });
    it('supports steps, ranges and lists', () => {
        expect(cronMatches('*/15 * * * *', at('2026-11-29T10:45:00'))).toBe(true);
        expect(cronMatches('*/15 * * * *', at('2026-11-29T10:46:00'))).toBe(false);
        expect(cronMatches('0 9-17 * * 1-5', at('2026-11-30T12:00:00'))).toBe(true); // Monday
        expect(cronMatches('0 9-17 * * 1-5', at('2026-11-29T12:00:00'))).toBe(false); // Sunday
        expect(cronMatches('30 4 * * 0,6', at('2026-11-29T04:30:00'))).toBe(true);
        expect(cronMatches('30 4 * * 7', at('2026-11-29T04:30:00'))).toBe(true); // 7 = Sunday
    });
    it('rejects malformed expressions', () => {
        expect(cronMatches('every day', new Date())).toBe(false);
    });
});
