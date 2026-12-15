import eslintPlugin from '@eslint/js'
import { defineConfig, globalIgnores } from 'eslint/config'
import { configs as tseslintConfigs } from 'typescript-eslint'
import stylisticPlugin from '@stylistic/eslint-plugin'

export default defineConfig(
    globalIgnores([
        'coverage/',
        'dist/',
        '.test-build/',
        '.superpowers/',
        // local plans and design documents, not part of the project
        'plans/',
        'demo/',
        '**/node_modules/',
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
        files: ['**/*.ts', '**/*.js'],
        ...eslintPlugin.configs.recommended,
    },
    {
        name: 'custom/typescript-eslint/recommended',
        files: ['**/*.ts'],
        extends: [
            ...tseslintConfigs.strictTypeChecked,
            ...tseslintConfigs.stylisticTypeChecked,
        ],
        languageOptions: {
            parserOptions: {
                projectService: true,
                tsconfigRootDir: import.meta.dirname,
                warnOnUnsupportedTypeScriptVersion: true,
            },
        },
        rules: {
            // with noUncheckedIndexedAccess every typed array index is
            // number | undefined; the strict config forbids the ! assertion,
            // this rule would forbid the `as number` that remains
            '@typescript-eslint/non-nullable-type-assertion-style': 'off',
        },
    },
    {
        // plain javascript files, like the plugin the cli tests load
        name: 'custom/javascript',
        files: ['**/*.js'],
        languageOptions: {
            globals: {
                Buffer: 'readonly',
                console: 'readonly',
                process: 'readonly',
                URL: 'readonly',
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
        files: ['**/*.ts', '**/*.js'],
        plugins: {
            '@stylistic': stylisticPlugin,
        },
        rules: {
            // this removes all legacy rules from eslint and typescript-eslint
            ...stylisticPlugin.configs['disable-legacy'].rules,
            // this adds the recommended rules from stylistic
            ...stylisticPlugin.configs.recommended.rules,
            // custom rules
            '@stylistic/indent': ['warn', 4],
            '@stylistic/indent-binary-ops': ['warn', 4],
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
