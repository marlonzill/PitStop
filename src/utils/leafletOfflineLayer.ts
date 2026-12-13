import L from 'leaflet';
import {
  drawCachedOrUpscaledTileOnCanvas,
  drawOfflineFallbackGridOnCanvas,
  drawTileFromMemoryCacheSync,
  type OfflineTileLayerKind,
} from './offlineMapsService';

export function createPitStopOfflineTileLayer(
  layerKind: OfflineTileLayerKind,
  maxNativeZoom = 18
): L.GridLayer {
  const OfflineLayer = L.GridLayer.extend({
    createTile(coords: L.Coords, done: L.DoneCallback) {
      const canvas = document.createElement('canvas');
      const tileSize = this.getTileSize();
      canvas.width = tileSize.x;
      canvas.height = tileSize.y;

      if (
        drawTileFromMemoryCacheSync(
          layerKind,
          coords.z,
          coords.x,
          coords.y,
          canvas,
          maxNativeZoom
        )
      ) {
        queueMicrotask(() => done(undefined, canvas));
        return canvas;
      }

      void drawCachedOrUpscaledTileOnCanvas(
        layerKind,
        coords.z,
        coords.x,
        coords.y,
        canvas,
        maxNativeZoom
      )
        .then((drawn) => {
          if (!drawn && (layerKind === 'streets' || layerKind === 'satellite')) {
            drawOfflineFallbackGridOnCanvas(
              canvas,
              coords.z,
              coords.x,
              coords.y,
              layerKind === 'streets' ? 'light' : 'dark'
            );
          }
          done(undefined, canvas);
        })
        .catch(() => {
          if (layerKind === 'streets' || layerKind === 'satellite') {
            drawOfflineFallbackGridOnCanvas(
              canvas,
              coords.z,
              coords.x,
              coords.y,
              layerKind === 'streets' ? 'light' : 'dark'
            );
          }
          done(undefined, canvas);
        });

      return canvas;
    },
  });

  return new (OfflineLayer as unknown as new (opts: L.GridLayerOptions) => L.GridLayer)({
    minZoom: 3,
    maxZoom: 20,
    tileSize: 256,
    keepBuffer: 3,
    updateWhenZooming: false,
  });
}
