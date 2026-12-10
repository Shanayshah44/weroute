// Each platform links only the map library it uses: Android draws the map with MapLibre (free OpenFreeMap tiles,
// no API key) and iOS keeps Apple Maps through react-native-maps.
module.exports = {
  dependencies: {
    'react-native-maps': { platforms: { android: null } },
    '@maplibre/maplibre-react-native': { platforms: { ios: null } },
  },
};
