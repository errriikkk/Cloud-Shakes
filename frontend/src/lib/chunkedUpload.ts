// Standalone chunked uploader (same protocol as Drive, see backend/src/routes/uploads.ts).
// Each part is a short request, so large files never hit proxy request timeouts.
import axios from "axios";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000";
const LANES = 4;
const RETRIES = 4;

export async function uploadChunked(
    file: File,
    opts: { purpose?: "drive" | "deploy"; folderId?: string | null; onProgress?: (loaded: number, total: number) => void; signal?: AbortSignal } = {},
): Promise<any> {
    const { data: start } = await axios.post(`${API}/api/files/uploads`, {
        name: file.name, size: file.size, mimeType: file.type || undefined, folderId: opts.folderId ?? null, purpose: opts.purpose,
    }, { withCredentials: true, signal: opts.signal });
    const { uploadId, partSize, totalParts } = start;
    const loaded = new Array(totalParts + 1).fill(0);
    const report = () => opts.onProgress?.(loaded.reduce((a, b) => a + b, 0), file.size);
    let next = 1;
    try {
        const worker = async () => {
            while (next <= totalParts) {
                const n = next++;
                const blob = file.slice((n - 1) * partSize, Math.min(n * partSize, file.size));
                for (let attempt = 0; ; attempt++) {
                    try {
                        await axios.put(`${API}/api/files/uploads/${uploadId}/parts/${n}`, blob, {
                            withCredentials: true, signal: opts.signal, timeout: 120000,
                            headers: { "Content-Type": "application/octet-stream" },
                            onUploadProgress: e => { loaded[n] = e.loaded; report(); },
                        });
                        loaded[n] = blob.size; report();
                        break;
                    } catch (e: any) {
                        loaded[n] = 0; report();
                        const s = e?.response?.status;
                        if (opts.signal?.aborted || (s && s < 500 && s !== 408 && s !== 429) || attempt >= RETRIES) throw e;
                        await new Promise(r => setTimeout(r, Math.min(8000, 500 * 2 ** attempt)));
                    }
                }
            }
        };
        await Promise.all(Array.from({ length: Math.min(LANES, totalParts) }, worker));
        const { data } = await axios.post(`${API}/api/files/uploads/${uploadId}/complete`, {}, { withCredentials: true, signal: opts.signal, timeout: 600000 });
        return data;
    } catch (e) {
        axios.delete(`${API}/api/files/uploads/${uploadId}`, { withCredentials: true }).catch(() => {});
        throw e;
    }
}
