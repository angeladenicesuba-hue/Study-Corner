const scale = (name) =>
  Object.fromEntries(
    [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950].map((s) => [s, `rgb(var(--${name}-${s}) / <alpha-value>)`])
  );

export default {
  darkMode: 'class',
  content: ['./web/index.html', './web/src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        slate: scale('slate'),
        blue: scale('blue'),
        emerald: scale('emerald'),
        amber: scale('amber'),
        red: scale('red'),
      },
      fontFamily: {
        display: ['"Playfair Display Variable"', 'Georgia', 'serif'],
      },
    },
  },
  plugins: [],
};
