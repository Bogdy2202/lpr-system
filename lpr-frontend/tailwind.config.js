/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./src/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        'dark-bg': '#000000',  // Negru închis
        'blue-glow': '#3b82f6',  // Albastru luminos pentru umbre și accente
      },
    },
  },
  plugins: [],
};
export default {
  theme: {
    extend: {},
  },
};
