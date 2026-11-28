"use client";

import { AlertTriangle, CheckCircle2, Info } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";

export type DialogTone = 'danger' | 'warning' | 'info' | 'success';

export const toneIcon = { danger: AlertTriangle, warning: AlertTriangle, info: Info, success: CheckCircle2 };
export const toneBadge: Record<DialogTone, string> = {
    danger: 'text-red-600 bg-red-500/10',
    warning: 'text-amber-600 bg-amber-500/10',
    info: 'text-blue-600 bg-blue-500/10',
    success: 'text-emerald-600 bg-emerald-500/10',
};
const toneButton: Record<DialogTone, string> = {
    danger: 'bg-red-600 hover:bg-red-700 text-white',
    warning: 'bg-amber-600 hover:bg-amber-700 text-white',
    info: 'bg-primary hover:opacity-90 text-primary-foreground',
    success: 'bg-emerald-600 hover:bg-emerald-700 text-white',
};

interface ConfirmModalProps {
    isOpen: boolean;
    onClose: () => void;
    onConfirm: () => void;
    title: string;
    message: string;
    type?: DialogTone;
    confirmText?: string;
    cancelText?: string;
    isLoading?: boolean;
}

export function ConfirmModal({
    isOpen, onClose, onConfirm, title, message,
    type = 'warning', confirmText = 'Confirmar', cancelText = 'Cancelar', isLoading = false,
}: ConfirmModalProps) {
    const Icon = toneIcon[type];
    return (
        <Modal isOpen={isOpen} onClose={onClose} width="max-w-md" dismissible={!isLoading}>
            <form onSubmit={(e) => { e.preventDefault(); if (!isLoading) onConfirm(); }}>
                <div className="flex items-start gap-4">
                    <div className={cn("w-11 h-11 rounded-xl flex items-center justify-center shrink-0", toneBadge[type])}>
                        <Icon className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 pt-0.5">
                        <h3 className="text-base font-semibold text-foreground">{title}</h3>
                        <p className="text-sm text-muted-foreground leading-relaxed mt-1 break-words">{message}</p>
                    </div>
                </div>
                <div className="flex flex-col-reverse sm:flex-row gap-2 sm:justify-end mt-6">
                    <Button type="button" variant="outline" onClick={onClose} disabled={isLoading} className="rounded-xl">
                        {cancelText}
                    </Button>
                    <Button type="submit" autoFocus disabled={isLoading} isLoading={isLoading} className={cn("rounded-xl font-semibold", toneButton[type])}>
                        {isLoading ? 'Procesando…' : confirmText}
                    </Button>
                </div>
            </form>
        </Modal>
    );
}
