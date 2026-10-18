/** @type {import('tailwindcss').Config} */
// Design tokens recovered from the original compiled stylesheet (dist/assets/*.css).
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ivory: { 50: '#fdfaf4', 100: '#faf4e8', 200: '#f3e9d6' },
        burgundy: { 50: '#faf0f1', 100: '#f1d9dc', 600: '#7a2434', 700: '#641c2a', 800: '#4f1621', 900: '#3a0f18' },
        earth: { 100: '#e9ddd0', 300: '#b79d82', 500: '#8a6a4d', 700: '#5e4630', 900: '#33261a' },
        gold: { 300: '#e4cd8f', 400: '#d6b36a', 500: '#bf9840' },
        terracotta: { 500: '#b5654a' },
      },
      fontFamily: {
        serif: ['"Cormorant Garamond"', 'Georgia', 'serif'],
        sans: ['Inter', 'system-ui', 'sans-serif'],
      },
      boxShadow: { card: '0 1px 2px rgba(51,38,26,.06), 0 8px 24px -12px rgba(51,38,26,.18)' },
      keyframes: { fadeUp: { '0%': { opacity: '0', transform: 'translateY(10px)' }, '100%': { opacity: '1', transform: 'none' } } },
      animation: { 'fade-up': 'fadeUp .5s ease both' },
    },
  },
  plugins: [],
}
