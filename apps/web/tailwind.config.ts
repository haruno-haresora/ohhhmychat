import type { Config } from "tailwindcss";

export default {
  darkMode: ["class", '[data-theme="frappe"]'],
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Noto Sans SC Variable", "Noto Sans SC", "Noto Sans", "Noto Color Emoji", "system-ui", "sans-serif"],
        serif: ["Noto Serif SC Variable", "Noto Serif SC", "Noto Serif", "Noto Color Emoji", "Georgia", "serif"],
      },
      colors: {
        canvas: "rgb(var(--canvas) / <alpha-value>)",
        surface: "rgb(var(--surface) / <alpha-value>)",
        raised: "rgb(var(--raised) / <alpha-value>)",
        ink: "rgb(var(--ink) / <alpha-value>)",
        muted: "rgb(var(--muted) / <alpha-value>)",
        line: "rgb(var(--line) / <alpha-value>)",
        accent: "rgb(var(--accent) / <alpha-value>)",
        "accent-soft": "rgb(var(--accent-soft) / <alpha-value>)",
        success: "rgb(var(--success) / <alpha-value>)",
        danger: "rgb(var(--danger) / <alpha-value>)",
      },
      boxShadow: {
        panel: "0 18px 50px rgba(38, 33, 26, .09)",
        float: "0 12px 36px rgba(38, 33, 26, .16)",
      },
      transitionTimingFunction: {
        "snappy": "cubic-bezier(.2,.8,.2,1)",
        "gentle": "cubic-bezier(.22,1,.36,1)",
      },
    },
  },
  plugins: [],
} satisfies Config;
