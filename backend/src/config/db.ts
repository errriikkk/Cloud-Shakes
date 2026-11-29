import { PrismaClient } from '@prisma/client';

/**
 * Raw client: sees everything, including items in the trash.
 * Only trash/purge code should use it.
 */
export const rawPrisma = new PrismaClient();

/**
 * Drive soft delete: files and folders in the trash have `deletedAt` set.
 * The default client hides them from every read, so no route can accidentally
 * list, share, search or download a trashed item.
 *
 * - findMany / findFirst / count / aggregate / groupBy: add `deletedAt: null`
 *   unless the caller filters on `deletedAt` explicitly (e.g. `deletedAt: undefined`
 *   to include the trash, or `{ not: null }` to list only the trash).
 * - findUnique(OrThrow): becomes findFirst with the same filter.
 * - Writes are untouched (restore/purge need to reach trashed rows).
 * - Nested `include` relations are NOT filtered: code that resolves a file through
 *   a relation (e.g. links) must check `deletedAt` itself.
 */
function scoped(args: any = {}) {
    const where = args.where || {};
    if (!Object.prototype.hasOwnProperty.call(where, 'deletedAt')) {
        return { ...args, where: { ...where, deletedAt: null } };
    }
    return args;
}

function softDeleteModel(model: 'file' | 'folder') {
    const raw: any = (rawPrisma as any)[model];
    return {
        findMany: ({ args, query }: any) => query(scoped(args)),
        findFirst: ({ args, query }: any) => query(scoped(args)),
        findFirstOrThrow: ({ args, query }: any) => query(scoped(args)),
        count: ({ args, query }: any) => query(scoped(args)),
        aggregate: ({ args, query }: any) => query(scoped(args)),
        groupBy: ({ args, query }: any) => query(scoped(args)),
        findUnique: ({ args }: any) => raw.findFirst(scoped(args)),
        findUniqueOrThrow: ({ args }: any) => raw.findFirstOrThrow(scoped(args)),
    };
}

const prisma = rawPrisma.$extends({
    name: 'drive-soft-delete',
    query: {
        file: softDeleteModel('file'),
        folder: softDeleteModel('folder'),
    },
});

export type AppPrisma = typeof prisma;
export default prisma;
