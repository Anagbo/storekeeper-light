/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      boxShadow: {
        card: "0 3px 18px rgba(23, 34, 29, 0.06)"
      }
    }
  },
  plugins: []
};
