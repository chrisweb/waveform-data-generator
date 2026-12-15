import eslintPlugin from '@eslint/js'
import { defineConfig, globalIgnores } from 'eslint/config'
import stylisticPlugin from '@stylistic/eslint-plugin'

export default defineConfig(
    globalIgnores([
        'coverage/',
        'downloads/',
        // local plans and design documents, not part of the project
        'plans/',
    ]),
    {
        name: 'custom/linter-options',
        linterOptions: {
            reportUnusedDisableDirectives: 'error',
            reportUnusedInlineConfigs: 'error',
        },
    },
    {
        name: 'custom/eslint/recommended',
        files: ['**/*.js'],
        ...eslintPlugin.configs.recommended,
    },
    {
        // all the code runs in node.js
        name: 'custom/node',
        files: ['**/*.js'],
        languageOptions: {
            globals: {
                Buffer: 'readonly',
                console: 'readonly',
                process: 'readonly',
                setImmediate: 'readonly',
                URL: 'readonly',
                URLSearchParams: 'readonly',
            },
        },
        rules: {
            'prefer-const': 'error',
            'no-var': 'error',
            'eqeqeq': 'error',
        },
    },
    {
        name: 'custom/stylistic/recommended',
        files: ['**/*.js'],
        plugins: {
            '@stylistic': stylisticPlugin,
        },
        rules: {
            // this removes all legacy rules from eslint
            ...stylisticPlugin.configs['disable-legacy'].rules,
            // this adds the recommended rules from stylistic
            ...stylisticPlugin.configs['recommended'].rules,
            // custom rules
            '@stylistic/indent': ['warn', 4],
            '@stylistic/quotes': ['warn', 'single', { avoidEscape: true, allowTemplateLiterals: 'always' }],
            '@stylistic/semi': ['warn', 'never'],
            '@stylistic/eol-last': 'off',
            '@stylistic/comma-dangle': ['warn', 'only-multiline'],
            '@stylistic/padded-blocks': 'off',
            '@stylistic/spaced-comment': 'off',
            '@stylistic/multiline-ternary': ['warn', 'always-multiline'],
            '@stylistic/arrow-parens': ['warn', 'as-needed', { requireForBlockBody: true }],
            '@stylistic/brace-style': ['warn', '1tbs', { allowSingleLine: true }],
            '@stylistic/operator-linebreak': ['warn', 'after'],
            '@stylistic/no-multiple-empty-lines': ['warn'],
            '@stylistic/no-trailing-spaces': ['warn'],
        },
    },
)
