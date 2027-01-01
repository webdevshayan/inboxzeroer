// Tailwind v4 compiles through PostCSS — without this file Next ships the raw
// `@import "tailwindcss"` source unresolved and no utility CSS is emitted.
const config = {
  plugins: {
    "@tailwindcss/postcss": {},
  },
};

export default config;
