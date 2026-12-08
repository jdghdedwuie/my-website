/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: { 950: '#000000', 900: '#0a0a0a', 800: '#141414', 700: '#262626', 500: '#7a746e', 300: '#b8b2ab', 100: '#ece9e5' },
        // тёмно-коричневый для ответов ИИ (эспрессо)
        cocoa: { 900: '#1a110b', 800: '#2a1a12', 700: '#3d2618', 100: '#f3e7dc' },
        // акцент: тёплая медь
        tide: { 500: '#d09a62', 600: '#b9834d' },
        ember: { 500: '#e5645a' },
      },
      // Всё скруглённее: перекрываем стандартную шкалу, чтобы округлость поменялась по всему приложению разом.
      borderRadius: { md: '0.75rem', lg: '1rem', xl: '1.25rem', '2xl': '1.75rem', '3xl': '2.25rem' },
      boxShadow: { soft: '0 8px 30px rgba(0,0,0,0.45)', sheet: '0 -10px 40px rgba(0,0,0,0.5)' },
      keyframes: {
        'bubble-in': { from: { opacity: '0', transform: 'translateY(8px) scale(0.98)' }, to: { opacity: '1', transform: 'none' } },
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        'fade-out': { from: { opacity: '1' }, to: { opacity: '0' } },
        'sheet-up': { from: { transform: 'translateY(100%)' }, to: { transform: 'none' } },
        'sheet-down': { from: { transform: 'none' }, to: { transform: 'translateY(100%)' } },
        'drawer-in': { from: { transform: 'translateX(-100%)' }, to: { transform: 'none' } },
        'drawer-out': { from: { transform: 'none' }, to: { transform: 'translateX(-100%)' } },
        dot: { '0%, 80%, 100%': { opacity: '0.25', transform: 'translateY(0)' }, '40%': { opacity: '1', transform: 'translateY(-3px)' } },
      },
      animation: {
        'bubble-in': 'bubble-in 0.28s cubic-bezier(0.2, 0.8, 0.2, 1)',
        'fade-in': 'fade-in 0.2s ease-out',
        'fade-out': 'fade-out 0.15s ease-in forwards',
        'sheet-up': 'sheet-up 0.3s cubic-bezier(0.2, 0.8, 0.2, 1)',
        'sheet-down': 'sheet-down 0.2s ease-in forwards',
        'drawer-in': 'drawer-in 0.26s cubic-bezier(0.2, 0.8, 0.2, 1)',
        'drawer-out': 'drawer-out 0.18s ease-in forwards',
        dot: 'dot 1.2s ease-in-out infinite',
      },
      fontFamily: { sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'] },
    },
  },
  plugins: [],
};
