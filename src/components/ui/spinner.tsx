import { cn } from "@/lib/utils";
import { CommitNudge } from "./use-commit-nudge";
import { VisuallyHidden } from "./visually-hidden";

type SpinnerProps = {
  size?: "sm" | "md" | "lg";
  label?: string;
  className?: string;
  /** Falso só em indicador que fica montado sem estar carregando (ver CommitNudge). */
  nudge?: boolean;
};

const sizes = { sm: "size-4", md: "size-6", lg: "size-10" };

// Indicador de carregamento acessível (role=status + rótulo oculto). Enquanto gira, empurra a tela de tempos em tempos: às
// vezes a resposta chega e o React não retoma (ver use-commit-nudge), e o botão ficava em "Carregando" sem fim.
export function Spinner({ size = "md", label = "Carregando", className, nudge = true }: SpinnerProps) {
  return (
    <span role="status" className={cn("inline-flex items-center justify-center", className)}>
      <svg className={cn("animate-spin text-current", sizes[size])} viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.2" strokeWidth="3" />
        <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      </svg>
      <VisuallyHidden>{label}</VisuallyHidden>
      {nudge ? <CommitNudge /> : null}
    </span>
  );
}
