import type { Metadata } from "next";
import { buildLinkMetadata } from "@/lib/linkMeta";

// Server-rendered Open Graph / Twitter metadata so chat apps show rich previews.
export async function generateMetadata({ params }: { params: Promise<{ linkId: string }> }): Promise<Metadata> {
    const { linkId } = await params;
    return buildLinkMetadata(linkId, "e");
}

export default function Layout({ children }: { children: React.ReactNode }) {
    return children;
}
