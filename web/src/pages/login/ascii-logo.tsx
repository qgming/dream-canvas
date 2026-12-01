import { useId, useState, type PointerEvent } from "react";
import { motion, useSpring } from "motion/react";
import { useMotionTokens, useShouldReduceMotion } from "@animate-ui/react/utils/motion";

const glyphRows = [
    "a7Kx02mQ9vB4nR8cF1sD6wH3pL5zT",
    "X3fN8rV1kY6bJ0uC7eM4hS9qA2dG",
    "0nW5tL2gP8xE3cR7mZ1vK6aF4jB9",
    "qH6sD9yA4uN0bT5iG2pX8rC1eM7w",
    "V2kF7zQ0dJ5nS8aL3xB6mR9cE4hP",
    "8uC1rY6fW3pG9tK2vN5sA0bH7eD4",
    "mZ4xB8jR1cL6qF0wT9nE3aV5kS2g",
    "J9dP3hM7sX2eA5rC8yN1uG6bQ0tK",
];
const glyphs = glyphRows.join("");

export function AsciiLogo() {
    const id = useId();
    const mask = `${id}-mask`;
    const text = `${id}-text`;
    const glow = `${id}-glow`;
    const wave = `${id}-wave`;
    const tokens = useMotionTokens();
    const reduceMotion = useShouldReduceMotion();
    const x = useSpring(276, tokens.spring.glyph);
    const y = useSpring(276, tokens.spring.glyph);
    const opacity = useSpring(0, tokens.spring.highlight);
    const [ripple, setRipple] = useState<{ x: number; y: number; id: number } | null>(null);
    const point = (event: PointerEvent<HTMLDivElement>) => {
        const rect = event.currentTarget.getBoundingClientRect();
        return { x: (event.clientX - rect.left) * 552 / rect.width, y: (event.clientY - rect.top) * 552 / rect.height };
    };
    const track = (event: PointerEvent<HTMLDivElement>) => {
        if (reduceMotion || event.pointerType === "touch") return;
        const pointer = point(event);
        x.set(pointer.x); y.set(pointer.y); opacity.set(.9);
    };
    const transition = { duration: tokens.transition.overlay.duration * 3, ease: tokens.ease.out };

    return <div className="landing-hero-logo" aria-hidden="true" onPointerEnter={track} onPointerMove={track} onPointerLeave={() => opacity.set(0)} onPointerCancel={() => opacity.set(0)} onPointerDown={(event) => {
        if (reduceMotion || event.button !== 0) return;
        const pointer = point(event);
        setRipple((previous) => ({ ...pointer, id: (previous?.id ?? 0) + 1 }));
    }}>
        <svg viewBox="0 0 552 552" className="pointer-events-none block size-full" focusable="false">
            <defs>
                <mask id={mask} maskUnits="userSpaceOnUse" x="0" y="0" width="552" height="552" style={{ maskType: "alpha" }}>
                    <image href="/logo.svg" width="552" height="552" />
                </mask>
                <g id={text} fontFamily="Menlo, ui-monospace, SFMono-Regular, Consolas, monospace" fontSize="10">
                    {Array.from({ length: 46 }, (_, index) => {
                        const offset = index * 19 % glyphs.length;
                        return <text key={index} x="0" y={index * 12 + 10} textLength="552" lengthAdjust="spacingAndGlyphs">{glyphs.repeat(2).slice(offset, offset + 92)}</text>;
                    })}
                </g>
                <motion.radialGradient id={glow} gradientUnits="userSpaceOnUse" cx={x} cy={y} r="150">
                    <stop stopColor="currentColor" />
                    <stop offset=".35" stopColor="currentColor" stopOpacity=".7" />
                    <stop offset="1" stopColor="currentColor" stopOpacity="0" />
                </motion.radialGradient>
            </defs>
            <g mask={`url(#${mask})`}>
                <use href={`#${text}`} fill="currentColor" style={{ opacity: "var(--logo-opacity)" }} />
                {!reduceMotion && <>
                    <motion.use href={`#${text}`} fill={`url(#${glow})`} style={{ opacity }} />
                    {ripple && <motion.g key={ripple.id} initial={{ opacity: 0 }} animate={{ opacity: [0, .85, 0] }} transition={transition}>
                        <defs>
                            <motion.radialGradient id={wave} gradientUnits="userSpaceOnUse" cx={ripple.x} cy={ripple.y} initial={{ r: 0 }} animate={{ r: 800 }} transition={transition}>
                                <stop offset=".7" stopColor="currentColor" stopOpacity="0" />
                                <stop offset=".85" stopColor="currentColor" />
                                <stop offset="1" stopColor="currentColor" stopOpacity="0" />
                            </motion.radialGradient>
                        </defs>
                        <use href={`#${text}`} fill={`url(#${wave})`} />
                    </motion.g>}
                </>}
            </g>
        </svg>
    </div>;
}
