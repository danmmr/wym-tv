module.exports = {
  root: true,
  extends: '@react-native',
  overrides: [
    {
      // Bitwise ops are deliberate here: hex decoding, Plex id/hash maths and
      // colour channel packing. Elsewhere the rule still catches a stray & or |.
      files: [
        'src/api/hex.ts',
        'src/api/plex.ts',
        'src/components/Screensaver.tsx',
        'src/hooks/useAccentColor.ts',
        'src/screens/styleColor.ts',
      ],
      rules: {'no-bitwise': 'off'},
    },
  ],
};
