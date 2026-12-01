import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useShouldReduceMotion } from "@animate-ui/react/utils/motion";
import { Button } from "@/components/ui/button";
import { GenerationProgress, type TaskProgress } from "@/components/generation-progress";
import { useThemeStore } from "@/stores/use-theme-store";
import { cn } from "@/lib/utils";
import { mountGenerationEffect } from "./renderer";
import "./style.css";

const arrivals = new Set<string>();
const delays = [0, 560, 220, 820, 380, 1040, 120, 700, 300];
const pausedStatuses = ["confirmation_required", "interrupted", "failed", "cancelled", "disconnected"];

export type GenerationMediaProps = {
    loading?: boolean; failed?: boolean; task?: TaskProgress; src?: string; fallbackSrc?: string;
    fresh?: boolean; arrivalKey?: string; index?: number; startedAt?: number;
    fit?: "contain" | "cover" | "fill"; className?: string; style?: CSSProperties;
    children?: ReactNode; actions?: ReactNode; label?: string; error?: string;
};

export function GenerationMedia({ loading = false, failed = false, task, src, fallbackSrc, fresh = false, arrivalKey, index = 0, startedAt, fit = "contain", className, style, children, actions, label, error }: GenerationMediaProps) {
    const { t } = useTranslation();
    const dark = useThemeStore((state) => state.theme === "dark");
    const reduced = Boolean(useShouldReduceMotion());
    const [active, setActive] = useState(loading || failed || fresh && (!arrivalKey || !arrivals.has(arrivalKey)));
    const [decoding, setDecoding] = useState(false);
    const [revealing, setRevealing] = useState(false);
    const [decodeError, setDecodeError] = useState(false);
    const [retry, setRetry] = useState(0);
    const canvas = useRef<HTMLCanvasElement>(null);
    const effect = useRef<ReturnType<typeof mountGenerationEffect> | null>(null);
    const start = useRef(startedAt || Date.now() - (fresh ? 800 : 0));
    const wasLoading = useRef(loading);
    const consumed = useRef<string | undefined>(undefined);
    const paused = failed || decodeError || loading && Boolean(task && pausedStatuses.includes(task.status));
    const finish = useRef(() => {});
    finish.current = () => { setActive(false); setRevealing(false); };

    useEffect(() => {
        if (loading && !wasLoading.current) {
            start.current = startedAt || Date.now(); setActive(true); setDecodeError(false); setRevealing(false);
            effect.current?.reset(start.current);
        }
        wasLoading.current = loading;
    }, [loading, startedAt]);

    useEffect(() => {
        if (!fresh || consumed.current === (arrivalKey || "arrival") || arrivalKey && arrivals.has(arrivalKey)) return;
        consumed.current = arrivalKey || "arrival"; setActive(true);
        if (arrivalKey) { arrivals.add(arrivalKey); if (arrivals.size > 1024) arrivals.delete(arrivals.values().next().value!); }
    }, [fresh, arrivalKey]);

    useEffect(() => {
        if (!active || !canvas.current) return;
        const instance = mountGenerationEffect(canvas.current, { dark, reduced, paused, fit, startedAt: start.current }, () => finish.current());
        effect.current = instance;
        return () => { instance.dispose(); effect.current = null; };
        // Rendering options are updated in place; theme/status changes must not restart arrival.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [active]);

    useEffect(() => { effect.current?.update({ dark, reduced, paused, fit }); }, [dark, reduced, paused, fit, active]);

    useEffect(() => {
        if (!active || loading || failed || !src) return;
        let cancelled = false;
        setDecoding(true); setDecodeError(false); setRevealing(false);
        effect.current?.reset(start.current, false);
        const decode = async (url: string) => {
            const image = new Image(); image.decoding = "async";
            if (new URL(url, location.href).origin !== location.origin) image.crossOrigin = "anonymous";
            image.src = url; await image.decode(); return image;
        };
        void decode(src).catch((failure) => fallbackSrc && fallbackSrc !== src ? decode(fallbackSrc) : Promise.reject(failure)).then((image) => {
            if (cancelled) return;
            effect.current?.reveal(image, Date.now() - start.current < 300, delays[index % delays.length], () => {
                if (!cancelled) { setDecoding(false); setRevealing(true); }
            });
        }).catch(() => { if (!cancelled) { setDecoding(false); setDecodeError(true); } });
        return () => { cancelled = true; };
    }, [active, loading, failed, src, fallbackSrc, index, retry]);

    const visible = active || loading || failed;
    const preparing = decoding || task?.status === "succeeded";
    const displayTask = decodeError ? { status: "failed", error: t("workspace.mediaDecodeFailed") }
        : failed ? { status: task && pausedStatuses.includes(task.status) ? task.status : "failed", error: error || task?.error }
        : revealing ? { status: "succeeded" } : preparing ? { status: "saving" } : task;
    const statusLabel = decodeError ? t("workspace.previewUnavailable") : failed ? undefined
        : revealing ? t("workspace.succeeded") : preparing ? t("workspace.preparingPreview") : label;
    return <div className={cn("generation-media relative isolate overflow-hidden rounded-xl", className)} style={style} data-generation-active={visible || undefined} data-generation-phase={!visible ? "settled" : revealing ? "revealing" : decodeError ? "decode-error" : paused ? "paused" : "waiting"}>
        <div className="generation-media-content size-full" inert={visible || undefined} style={{ opacity: visible ? 0 : undefined }}>{children}</div>
        {active ? <canvas ref={canvas} aria-hidden className="pointer-events-none absolute inset-0 size-full" /> : null}
        {visible ? <div data-paused={paused || undefined} className={cn("generation-media-status absolute inset-x-3 top-3 flex max-h-[calc(100%-24px)] flex-col items-center gap-2 overflow-y-auto text-center", revealing && "generation-media-arrived")}>
            <GenerationProgress task={displayTask} media label={statusLabel} />
            {decodeError ? <div className="flex flex-wrap justify-center gap-2"><Button variant="outline" size="sm" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); setRetry((value) => value + 1); }}>{t("workspace.retry")}</Button><Button variant="ghost" size="sm" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); finish.current(); }}>{t("workspace.viewOriginal")}</Button></div> : actions}
        </div> : null}
    </div>;
}
