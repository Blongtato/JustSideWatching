import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/cn';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'light';
type Size = 'sm' | 'md' | 'lg';

const styles: Record<Variant, string> = {
  primary: 'bg-accent text-white hover:bg-accent/90 shadow-[0_8px_24px_-12px_rgb(139_92_246/0.8)]',
  secondary: 'bg-elevated text-fg hover:bg-[#252a37] border border-line',
  ghost: 'text-fg/90 hover:bg-white/5',
  danger: 'bg-danger/90 text-white hover:bg-danger',
  light: 'bg-fg text-bg hover:bg-white',
};
const sizes: Record<Size, string> = { sm: 'h-8 px-3 text-xs gap-1.5', md: 'h-10 px-4 text-sm gap-2', lg: 'h-12 px-6 text-base gap-2.5' };

export const buttonClass = (variant: Variant = 'primary', size: Size = 'md', extra?: string) =>
  cn('inline-flex items-center justify-center rounded-lg font-semibold transition-all duration-200 ease-out-soft disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap select-none', styles[variant], sizes[size], extra);

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> { variant?: Variant; size?: Size; loading?: boolean; icon?: ReactNode }

export const Button = forwardRef<HTMLButtonElement, Props>(function Button({ variant, size, loading, icon, className, children, disabled, ...rest }, ref) {
  return (
    <button ref={ref} className={buttonClass(variant, size, className)} disabled={disabled || loading} {...rest}>
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
});

export function ButtonLink({ variant, size, icon, className, children, ...rest }: LinkProps & { variant?: Variant; size?: Size; icon?: ReactNode }) {
  return (
    <Link className={buttonClass(variant, size, className)} {...rest}>
      {icon}
      {children}
    </Link>
  );
}

export const IconButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean; size?: 'sm' | 'md' }>(
  function IconButton({ label, active, className, children, size = 'md', ...rest }, ref) {
    return (
      <button
        ref={ref}
        aria-label={label}
        title={label}
        aria-pressed={active}
        className={cn(
          'inline-flex items-center justify-center rounded-full border transition-all duration-200 disabled:opacity-50',
          size === 'sm' ? 'size-8' : 'size-10',
          active ? 'bg-accent/20 border-accent text-accent' : 'bg-black/30 border-white/15 text-fg hover:border-white/40 hover:bg-white/10',
          className,
        )}
        {...rest}
      >
        {children}
      </button>
    );
  },
);
