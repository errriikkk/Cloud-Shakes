"use client";

import { use, useCallback, useEffect, useMemo, useState } from "react";
import axios from "axios";
import { format } from "date-fns";
import { es } from "date-fns/locale";
import { FileText, Lock, Loader2, AlertTriangle, Calendar, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { TipTapEditor } from "@/components/editor/TipTapEditor";
import { BuiltWithBadge } from "@/components/BuiltWithBadge";
import { useBranding } from "@/lib/branding";
import { getWithRetry, API_BASE, PublicLinkInfo, sanitizeHtml } from "@/lib/share";

interface DocumentData { id: string; title: string; content: any; updatedAt: string }

export default function PublicDocumentPage({ params }: { params: Promise<{ linkId: string }> }) {
    const { linkId } = use(params);
    const { cloudName, logoUrl } = useBranding();
    const [info, setInfo] = useState<PublicLinkInfo | null>(null);
    const [doc, setDoc] = useState<DocumentData | null>(null);
    const [state, setState] = useState<'loading' | 'locked' | 'ready' | 'expired' | 'notfound'>('loading');
    const [password, setPassword] = useState("");
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);

    const open = useCallback(async (pw?: string) => {
        const res = await axios.post(`${API_BASE}/api/links/${linkId}/verify`, pw ? { password: pw } : {});
        if (res.data.type !== 'document' || !res.data.document) throw new Error('not a document');
        setDoc(res.data.document);
        setState('ready');
    }, [linkId]);

    useEffect(() => {
        getWithRetry(`${API_BASE}/api/links/${linkId}`)
            .then(async res => {
                setInfo(res.data);
                if (res.data.type !== 'document') { window.location.replace(`/s/${linkId}`); return; }
                if (res.data.isPasswordProtected) setState('locked');
                else await open();
            })
            .catch(err => setState(err?.response?.status === 410 ? 'expired' : 'notfound'));
    }, [linkId, open]);

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try { await open(password); }
        catch (err: any) {
            const s = err?.response?.status;
            setError(s === 429 ? 'Demasiados intentos. Espera unos minutos.' : s === 401 ? 'Contraseña incorrecta' : 'No se pudo abrir el documento');
        } finally { setBusy(false); }
    };

    // Legacy documents stored as HTML are sanitised; TipTap JSON is rendered by the editor (schema-safe).
    const legacyHtml = useMemo(() => {
        const c = doc?.content;
        const html = typeof c === 'string' ? c : (c && typeof c.html === 'string' ? c.html : null);
        return html ? sanitizeHtml(html) : null;
    }, [doc]);

    const brand = (
        <a href="/" className="flex items-center gap-2.5 min-w-0">
            <img src={logoUrl || "/logo-512.png"} alt="" className="w-7 h-7 rounded-lg object-cover border border-border/60" />
            <span className="font-semibold text-sm text-foreground truncate">{cloudName}</span>
        </a>
    );

    if (state === 'loading') {
        return <div className="min-h-screen flex items-center justify-center"><Loader2 className="w-7 h-7 animate-spin text-muted-foreground" /></div>;
    }

    if (state === 'expired' || state === 'notfound') {
        return (
            <div className="min-h-screen flex items-center justify-center p-4 bg-muted/20">
                <div className="max-w-sm w-full bg-background border border-border/60 rounded-2xl p-10 text-center">
                    {state === 'expired' ? <Calendar className="w-8 h-8 mx-auto text-muted-foreground" /> : <AlertTriangle className="w-8 h-8 mx-auto text-muted-foreground" />}
                    <h1 className="text-lg font-semibold mt-4">{state === 'expired' ? 'Enlace caducado' : 'Enlace no encontrado'}</h1>
                    <p className="text-sm text-muted-foreground mt-2">{state === 'expired' ? 'Este enlace ya no está disponible.' : 'El enlace no existe o se ha eliminado.'}</p>
                </div>
            </div>
        );
    }

    if (state === 'locked') {
        return (
            <div className="min-h-screen flex flex-col items-center justify-center p-4 bg-muted/20">
                <div className="max-w-sm w-full bg-background border border-border/60 rounded-2xl p-8">
                    <div className="w-12 h-12 rounded-xl bg-primary/10 text-primary flex items-center justify-center mx-auto"><Lock className="w-6 h-6" /></div>
                    <h1 className="text-lg font-semibold text-center mt-4">Documento protegido</h1>
                    {info?.documentTitle && <p className="text-sm text-center text-foreground/80 mt-1 truncate">{info.documentTitle}</p>}
                    <form onSubmit={submit} className="mt-6 space-y-3">
                        <Input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Contraseña" aria-label="Contraseña" autoFocus className="h-11 rounded-xl" />
                        {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
                        <Button type="submit" disabled={busy || !password} isLoading={busy} className="w-full h-11 rounded-xl font-semibold">Abrir</Button>
                    </form>
                </div>
                <div className="mt-8"><BuiltWithBadge /></div>
            </div>
        );
    }

    return (
        <div className="min-h-screen bg-muted/20">
            <header className="sticky top-0 z-10 bg-background/85 backdrop-blur border-b border-border/50">
                <div className="max-w-4xl mx-auto px-4 h-14 flex items-center justify-between gap-4">
                    {brand}
                    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><ShieldCheck className="w-4 h-4" /> Solo lectura</span>
                </div>
            </header>
            <main className="max-w-4xl mx-auto px-4 py-8">
                <div className="flex items-center gap-3 mb-6">
                    <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center"><FileText className="w-5 h-5" /></div>
                    <div className="min-w-0">
                        <h1 className="text-xl font-semibold text-foreground truncate">{doc?.title}</h1>
                        {doc?.updatedAt && (
                            <p className="text-xs text-muted-foreground">Actualizado el {format(new Date(doc.updatedAt), "d 'de' MMMM 'de' yyyy", { locale: es })}</p>
                        )}
                    </div>
                </div>
                <article className="bg-background rounded-2xl border border-border/50 shadow-sm p-6 sm:p-12">
                    {legacyHtml !== null ? (
                        <div className="prose prose-slate dark:prose-invert max-w-none" dangerouslySetInnerHTML={{ __html: legacyHtml || '<p>Documento vacío</p>' }} />
                    ) : (
                        <TipTapEditor content={doc?.content} onChange={() => {}} editable={false} />
                    )}
                </article>
                <div className="mt-10 flex justify-center"><BuiltWithBadge /></div>
            </main>
        </div>
    );
}
