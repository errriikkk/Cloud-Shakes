"use client";

// Legacy URL (/s/:id/raw) handed out by older versions: forward to the real content endpoint.
import { use, useEffect } from "react";
import { API_BASE } from "@/lib/share";

export default function LegacyRawRedirect({ params }: { params: Promise<{ linkId: string }> }) {
    const { linkId } = use(params);
    useEffect(() => {
        window.location.replace(`${API_BASE}/api/links/${encodeURIComponent(linkId)}/raw${window.location.search}`);
    }, [linkId]);
    return null;
}
