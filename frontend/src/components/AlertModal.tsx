"use client";

import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import { DialogTone, toneBadge, toneIcon } from "@/components/ConfirmModal";

interface AlertModalProps {
    isOpen: boolean;
    onClose: () => void;
    title: string;
    message: string;
    type?: DialogTone;
    buttonText?: string;
}

export function AlertModal({ isOpen, onClose, title, message, type = 'info', buttonText = 'Aceptar' }: AlertModalProps) {
    const Icon = toneIcon[type];
    return (
        <Modal isOpen={isOpen} onClose={onClose} width="max-w-md">
            <div className="flex items-start gap-4">
                <div className={cn("w-11 h-11 rounded-xl flex items-center justify-center shrink-0", toneBadge[type])}>
                    <Icon className="w-5 h-5" />
                </div>
                <div className="min-w-0 pt-0.5">
                    <h3 className="text-base font-semibold text-foreground">{title}</h3>
                    <p className="text-sm text-muted-foreground leading-relaxed mt-1 break-words whitespace-pre-line">{message}</p>
                </div>
            </div>
            <div className="flex justify-end mt-6">
                <Button type="button" autoFocus onClick={onClose} className="rounded-xl font-semibold w-full sm:w-auto">
                    {buttonText}
                </Button>
            </div>
        </Modal>
    );
}
