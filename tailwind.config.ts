import type { Config } from 'tailwindcss'

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Bound to the CSS variables in styles.css so day/night needs no
        // Tailwind class swapping — just a data-theme change on <html>.
        canvas: 'var(--vm-canvas)',
        surface: 'var(--vm-surface)',
        ink: {
          DEFAULT: 'var(--vm-ink)',
          muted: 'var(--vm-ink-muted)',
        },
        accent: 'var(--vm-accent)',
        danger: 'var(--vm-danger)',
      },
      screens: {
        // Common Vietnamese car head-unit resolutions. Car Mode is built and
        // screenshot-tested against these, not just phone widths.
        headunit: '1024px',
        headunitLg: '1280px',
      },
    },
  },
  plugins: [],
} satisfies Config
