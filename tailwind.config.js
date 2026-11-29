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
      fontFamily: { sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'] },
    },
  },
  plugins: [],
};
