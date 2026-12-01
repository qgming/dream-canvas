import { Monitor, Moon, Sun } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ThemeToggler } from "@animate-ui/react/primitives/effects/theme-toggler";
import { useThemeStore } from "@/stores/use-theme-store";

import { Button, type ButtonProps } from "./button";

const themeIcons = { light: Sun, dark: Moon, system: Monitor };
const nextThemes = { system: "light", light: "dark", dark: "system" } as const;

export const AnimatedThemeToggler = ({ children, onClick, ...props }: ButtonProps) => {
    const { t } = useTranslation();
    const mode = useThemeStore((state) => state.mode);
    const theme = useThemeStore((state) => state.theme);
    const setTheme = useThemeStore((state) => state.setTheme);

    return (
        <ThemeToggler theme={mode} resolvedTheme={theme} setTheme={setTheme}>
            {({ effective, toggleTheme }) => {
                const next = nextThemes[effective];
                const Icon = themeIcons[effective];
                const label = t("theme.cycle", { current: t(`settings.${effective}`), next: t(`settings.${next}`) });
                return <Button
                    variant="ghost" size="icon"
                    {...props}
                    title={props.title ?? label}
                    aria-label={props["aria-label"] ?? label}
                    onClick={(event) => {
                        onClick?.(event);
                        if (event.defaultPrevented) return;
                        void toggleTheme(next);
                    }}
                >
                    {children ?? <Icon />}
                </Button>;
            }}
        </ThemeToggler>
    );
};
