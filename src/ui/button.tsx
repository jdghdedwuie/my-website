import { cva, type VariantProps } from 'class-variance-authority';
import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

const variants = cva(
  'inline-flex select-none items-center justify-center rounded-2xl text-sm font-medium transition duration-150 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tide-500',
  {
    variants: {
      variant: {
        primary: 'bg-tide-600 text-white hover:bg-tide-500',
        ghost: 'bg-ink-800 text-ink-300 hover:bg-ink-700',
        outline: 'border border-ink-700 text-ink-300 hover:bg-ink-800',
        danger: 'bg-ember-500 text-white hover:opacity-90',
      },
      size: { sm: 'h-9 rounded-full px-4', md: 'h-10 px-4', lg: 'h-12 px-5' },
    },
    defaultVariants: { variant: 'ghost', size: 'md' },
  },
);

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof variants> {}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, ...p }, ref) => (
  <button ref={ref} className={cn(variants({ variant, size }), className)} {...p} />
));
Button.displayName = 'Button';
