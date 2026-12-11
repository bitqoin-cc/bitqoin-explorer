/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './client/**/*.{html,js}',
    './imports/**/*.{html,js}',
    './public/**/*.{html,js}',
    './server/**/*.{html,js}',
  ],
  darkMode: 'class', // Enable class-based dark mode
  theme: {
    extend: {
      colors: {
        'qrl-primary': '#000000',
        'qrl-secondary': '#0A0D14',
        'qrl-surface': '#0A0D14',
        'qrl-accent': '#00F0FF',
        'qrl-accent-secondary': '#00F0FF',
        'qrl-blue': '#00F0FF',
        'qrl-text': '#ffffff',
        'qrl-text-secondary': '#b3b3b3',
        'qrl-border': '#1E293B',
      },
      fontFamily: {
        din: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: [
          'Hack',
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'Monaco',
          'Consolas',
          'Liberation Mono',
          'Courier New',
          'monospace',
        ],
      },
      boxShadow: {
        accent: '0 0 12px rgba(0, 240, 255, 0.15)',
        'accent-lg': '0 0 24px rgba(0, 240, 255, 0.25)',
        blue: '0 0 12px rgba(0, 240, 255, 0.15)',
        'inner-glow': 'inset 0 1px 2px rgba(255, 255, 255, 0.04)',
      },
      backgroundImage: {
        'gradient-accent':
          'linear-gradient(135deg, rgba(255, 167, 41, 0.1), rgba(74, 175, 255, 0.05))',
        'gradient-card-top': 'linear-gradient(90deg, #00F0FF, #00F0FF)',
        'gradient-header-border':
          'linear-gradient(90deg, #00F0FF, #00F0FF, transparent)',
      },
      animation: {
        'pulse-slow': 'pulse 3s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'card-hover': 'cardHover 0.2s ease-out forwards',
      },
      keyframes: {
        cardHover: {
          '0%': { transform: 'translateY(0)' },
          '100%': { transform: 'translateY(-2px)' },
        },
      },
    },
  },
  plugins: [],
}
