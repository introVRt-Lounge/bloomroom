import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

/**
 * Only the rules of hooks (#338): a hook after an early return type-checks,
 * builds, and blanks the page the first time the return is taken.
 */
export default [
    {
        files: ["client/**/*.{ts,tsx}"],
        languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
        plugins: { "react-hooks": reactHooks },
        // Comments that switch off rules this config does not load are not errors.
        linterOptions: { reportUnusedDisableDirectives: "off" },
        rules: { "react-hooks/rules-of-hooks": "error" },
    },
];
