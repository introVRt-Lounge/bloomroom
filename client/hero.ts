import { heroui } from "@heroui/react";

/* Bloomroom colours (#349). One dark theme; light mode is not offered. */
export default heroui({
  themes: {
    dark: {
      colors: {
        background: "#071C19",
        foreground: "#EFFFF8",
        focus: "#5EEAB0",
        primary: { DEFAULT: "#5EEAB0", foreground: "#071C19" },
        secondary: { DEFAULT: "#6EB8FF", foreground: "#071C19" },
        content1: "#12342E",
        content2: "#1C4A41",
        default: {
          50: "#0B2621",
          100: "#12342E",
          200: "#1C4A41",
          300: "#2B6356",
          400: "#3D7D6E",
          500: "#7FA89A",
          600: "#A9CFC2",
          700: "#C9E4DA",
          800: "#DDF0E8",
          900: "#EFFFF8",
          DEFAULT: "#1C4A41",
          foreground: "#EFFFF8",
        },
      },
    },
  },
});
