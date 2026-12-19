import { useCallback, useEffect, useRef } from 'react';
import { View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import type { MapMarker } from '@/lib/discovery';
import type { Coordinates } from '@/lib/location';

// Leaflet + OpenStreetMap inside a WebView: no Google Maps SDK, no API key, no billing,
// and no native map view that can crash a release build. The page posts map taps back to
// React Native and receives marker/route updates through window.__update.
const MAP_HTML = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
<style>
  html, body, #map { height: 100%; margin: 0; padding: 0; background: #e8eef3; }
  .pin { width: 20px; height: 20px; border-radius: 50% 50% 50% 0; transform: rotate(-45deg); border: 2px solid #ffffff; box-shadow: 0 1px 4px rgba(0,0,0,0.45); box-sizing: border-box; }
  .pin-driver { width: 24px; height: 24px; border: 3px solid #ffffff; box-shadow: 0 0 0 3px rgba(231,111,81,0.35), 0 2px 6px rgba(0,0,0,0.45); }
  .marker { width: 27px; height: 27px; border-radius: 50%; border: 2px solid #ffffff; box-sizing: border-box; display: flex; align-items: center; justify-content: center; color: #ffffff; font: 800 11px system-ui, -apple-system, sans-serif; box-shadow: 0 2px 7px rgba(0,0,0,0.42); }
  .marker-driver { background: #1f8a70; }
  .marker-demand { width: 31px; height: 31px; border-radius: 16px; background: #d97706; box-shadow: 0 0 0 4px rgba(217,119,6,0.24), 0 2px 7px rgba(0,0,0,0.42); }
  .marker-pickup { background: #0f766e; }
  .marker-customer { background: #2563eb; }
  #fallback { display: none; position: absolute; inset: 0; align-items: center; justify-content: center; padding: 20px; text-align: center; font: 14px system-ui, sans-serif; color: #334155; background: #e8eef3; }
  .leaflet-control-attribution { font-size: 10px; }
  body.dark .leaflet-tile-pane { filter: invert(1) hue-rotate(180deg) brightness(0.86) contrast(0.9); }
  body.dark #map { background: #10141a; }
  body.dark #fallback { background: #10141a; color: #cbd5e1; }
  body.dark .leaflet-control-attribution { background: rgba(8,10,14,0.78); color: #cbd5e1; }
  body.dark .leaflet-control-attribution a { color: #5eead4; }
  body.dark .leaflet-bar a { background: #1c1f26; color: #e2e8f0; border-bottom-color: #2b303a; }
  body.dark .leaflet-bar a:hover { background: #262b35; }
  body.dark .pin-pickup { background: #2dd4bf !important; }
  body.dark .pin-drop { background: #cbd5e1 !important; }
  body.dark .pin-driver { background: #fb923c !important; }
  body.dark .pin-customer { background: #60a5fa !important; }
  body.dark .marker-driver { background: #5eead4; color: #042f2e; }
  body.dark .marker-pickup { background: #2dd4bf; color: #042f2e; }
  body.dark .marker-demand { background: #f59e0b; color: #0b1220; }
  body.dark .marker-customer { background: #60a5fa; color: #0b1220; }
</style>
</head>
<body>
<div id="map"></div>
<div id="fallback">The map needs an internet connection to load OpenStreetMap tiles. Your location and booking still work.</div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
(function () {
  function post(message) {
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(message));
  }
  if (!window.L) {
    document.getElementById('fallback').style.display = 'flex';
    post({ type: 'error', message: 'Leaflet failed to load' });
    return;
  }

  // Start around Dera Murad Jamali, Balochistan instead of the world view.
  // The first real payload immediately fits/centres on the ride points.
  var map = L.map('map', { zoomControl: true, attributionControl: true }).setView([28.5466, 68.2231], 11);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors'
  }).addTo(map);

  function pin(color, driver, kind) {
    var kindClass = kind ? ' pin-' + kind : '';
    return L.divIcon({
      className: '',
      html: '<div class="pin' + (driver ? ' pin-driver' : '') + kindClass + '" style="background:' + color + '"></div>',
      iconSize: driver ? [24, 24] : [20, 20],
      iconAnchor: driver ? [12, 24] : [10, 20]
    });
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch];
    });
  }

  function markerIcon(kind, label) {
    var fallback = kind === 'driver' ? 'D' : kind === 'demand' ? 'D' : kind === 'pickup' ? 'P' : 'C';
    var text = escapeHtml(label || fallback).slice(0, 2);
    return L.divIcon({
      className: '',
      html: '<div class="marker marker-' + escapeHtml(kind) + '">' + text + '</div>',
      iconSize: kind === 'demand' ? [31, 31] : [27, 27],
      iconAnchor: kind === 'demand' ? [15, 15] : [13, 13]
    });
  }

  var pickupMarker = null;
  var dropMarker = null;
  var driverMarker = null;
  var customerMarker = null;
  var routeLine = null;
  var markersLayer = L.layerGroup().addTo(map);
  var lastFitToken = null;

  map.on('click', function (event) {
    post({ type: 'tap', latitude: event.latlng.lat, longitude: event.latlng.lng });
  });

  function toPoint(c) {
    if (!c || typeof c.latitude !== 'number' || typeof c.longitude !== 'number') return null;
    if (!isFinite(c.latitude) || !isFinite(c.longitude)) return null;
    return [c.latitude, c.longitude];
  }

  window.__update = function (state) {
    try {
      state = state || {};
      document.body.classList.toggle('dark', Boolean(state.dark));
      var mapEl = document.getElementById('map');
      if (mapEl && state.mapBackground) mapEl.style.background = state.mapBackground;

      var center = state.center;
      var pickupPoint = state.pickup || center;
      var pickupAt = toPoint(pickupPoint);
      var dropAt = toPoint(state.drop);
      var driverAt = toPoint(state.driver);
      var customerAt = toPoint(state.customer);
      var points = [];
      if (pickupAt) points.push(pickupAt);
      if (dropAt) points.push(dropAt);
      if (driverAt) points.push(driverAt);
      if (customerAt) points.push(customerAt);

      markersLayer.clearLayers();
      var markers = Array.isArray(state.markers) ? state.markers : [];
      for (var i = 0; i < markers.length; i += 1) {
        var marker = markers[i];
        var at = toPoint(marker);
        if (!at) continue;
        var kind = marker.kind || 'pickup';
        L.marker(at, {
          icon: markerIcon(kind, marker.label),
          title: marker.label || kind,
          zIndexOffset: kind === 'demand' ? 300 : kind === 'driver' ? 400 : 200
        }).addTo(markersLayer);
        if (state.fitMarkers !== false) points.push(at);
      }

      if (pickupAt) {
        if (!pickupMarker) pickupMarker = L.marker(pickupAt, { icon: pin('#1f8a70', false, 'pickup'), title: 'Pickup' }).addTo(map);
        else pickupMarker.setLatLng(pickupAt);
      }

      if (dropAt) {
        if (!dropMarker) dropMarker = L.marker(dropAt, { icon: pin('#264653', false, 'drop'), title: 'Drop-off' }).addTo(map);
        else dropMarker.setLatLng(dropAt);
      } else if (dropMarker) {
        map.removeLayer(dropMarker);
        dropMarker = null;
      }

      if (driverAt) {
        if (!driverMarker) driverMarker = L.marker(driverAt, { icon: pin('#e76f51', true, 'driver'), title: 'Driver', zIndexOffset: 500 }).addTo(map);
        else driverMarker.setLatLng(driverAt);
      } else if (driverMarker) {
        map.removeLayer(driverMarker);
        driverMarker = null;
      }

      if (customerAt) {
        if (!customerMarker) customerMarker = L.marker(customerAt, { icon: pin('#2563eb', false, 'customer'), title: 'Customer' }).addTo(map);
        else customerMarker.setLatLng(customerAt);
      } else if (customerMarker) {
        map.removeLayer(customerMarker);
        customerMarker = null;
      }

      if (state.route && state.route.length > 1) {
        var line = state.route.map(function (point) { return [point.latitude, point.longitude]; });
        var routeColor = state.dark ? '#5eead4' : '#1f8a70';
        if (!routeLine) routeLine = L.polyline(line, { color: routeColor, weight: 4 }).addTo(map);
        else {
          routeLine.setLatLngs(line);
          routeLine.setStyle({ color: routeColor });
        }
      } else if (routeLine) {
        map.removeLayer(routeLine);
        routeLine = null;
      }

      var fitToken = state.fitToken === undefined || state.fitToken === null
        ? JSON.stringify({ pickup: pickupAt, drop: dropAt, driver: driverAt, customer: customerAt, markers: markers.map(function (m) { return m.id; }) })
        : String(state.fitToken);
      var shouldFit = Boolean(state.fit) && fitToken !== lastFitToken && points.length > 0;
      if (shouldFit) {
        lastFitToken = fitToken;
        if (points.length === 1) {
          map.setView(points[0], 15, { animate: false });
        } else {
          map.fitBounds(L.latLngBounds(points).pad(0.24), { maxZoom: 16, animate: false });
        }
      } else if (center && state.recenter) {
        var anchor = toPoint(center) || pickupAt;
        if (anchor) map.setView(anchor, Math.max(map.getZoom(), 15), { animate: true });
      } else if (!lastFitToken && points.length > 0) {
        // Even without an explicit fit, never leave the map at the world view.
        map.fitBounds(L.latLngBounds(points).pad(0.24), { maxZoom: 16, animate: false });
      }
      map.invalidateSize();
      post({ type: 'updated' });
    } catch (error) {
      post({ type: 'error', message: String(error) });
    }
  };

  post({ type: 'ready' });
})();
</script>
</body>
</html>`;

type Props = {
  center: Coordinates;
  /** Pickup marker when the map viewport is centred somewhere else (e.g. on the driver). */
  pickup?: Coordinates;
  driver?: Coordinates;
  customer?: Coordinates;
  drop?: Coordinates;
  route?: Coordinates[];
  /** Generic discovery markers (drivers, demand pins, pending pickups). */
  markers?: MapMarker[];
  /** Fit marker positions into view. Defaults to true when markers are present. */
  fitMarkers?: boolean;
  /** Fit all supplied points into view. Defaults to true when a drop point or markers are present. */
  fit?: boolean;
  /** Change this token to trigger another fit (e.g. first driver location). */
  fitToken?: string;
  /** Keep the viewport centred on `center` as it changes. Defaults to true when there is no drop. */
  recenter?: boolean;
  onPress?: (location: Coordinates) => void;
  /** Use dark map tiles/background for Midnight Drive and Royal Dusk. */
  mapDark?: boolean;
  mapBackground?: string;
};

export function MapView({
  center,
  pickup,
  driver,
  customer,
  drop,
  route,
  markers,
  fitMarkers,
  fit,
  fitToken,
  recenter,
  onPress,
  mapDark,
  mapBackground,
}: Props) {
  const webRef = useRef<WebView>(null);
  const readyRef = useRef(false);
  const lastPayloadRef = useRef('');

  const cleanMarkers = (markers ?? []).map(marker => ({
    id: marker.id,
    latitude: marker.latitude,
    longitude: marker.longitude,
    kind: marker.kind,
    label: marker.label,
  }));
  const hasMarkers = cleanMarkers.length > 0;

  const payload = JSON.stringify({
    center,
    pickup: pickup || null,
    driver: driver || null,
    customer: customer || null,
    drop: drop || null,
    route: route && route.length > 1 ? route : null,
    markers: cleanMarkers,
    fitMarkers: fitMarkers ?? true,
    fit: fit ?? (Boolean(drop) || hasMarkers),
    fitToken: fitToken ?? null,
    recenter: recenter ?? !drop,
    dark: Boolean(mapDark),
    mapBackground: mapBackground ?? '#e8eef3',
  });

  const send = useCallback(() => {
    if (!readyRef.current) return;
    const script = `window.__update && window.__update(${payload}); true;`;
    webRef.current?.injectJavaScript(script);
    lastPayloadRef.current = payload;
  }, [payload]);

  useEffect(() => {
    if (payload !== lastPayloadRef.current) send();
  }, [payload, send]);

  const handleMessage = useCallback((event: WebViewMessageEvent) => {
    try {
      const data = JSON.parse(event.nativeEvent.data) as {
        type?: string;
        latitude?: number;
        longitude?: number;
      };
      if (data.type === 'ready') {
        readyRef.current = true;
        send();
      } else if (data.type === 'updated') {
        readyRef.current = true;
      }
      if (data.type === 'tap' && typeof data.latitude === 'number' && typeof data.longitude === 'number') {
        onPress?.({ latitude: data.latitude, longitude: data.longitude });
      }
    } catch {
      // Ignore malformed messages from the page.
    }
  }, [onPress, send]);

  const background = mapBackground ?? '#e8eef3';
  return (
    <View style={{ flex: 1, backgroundColor: background }}>
      <WebView
        ref={webRef}
        source={{ html: MAP_HTML, baseUrl: 'https://deraride.local' }}
        originWhitelist={['*']}
        javaScriptEnabled
        domStorageEnabled
        setSupportMultipleWindows={false}
        mixedContentMode="always"
        style={{ flex: 1, backgroundColor: background }}
        onLoadEnd={() => {
          readyRef.current = true;
          send();
        }}
        onMessage={handleMessage}
        onShouldStartLoadWithRequest={request => (
          request.url.startsWith('about:') ||
          request.url.startsWith('data:') ||
          request.url.startsWith('blob:') ||
          request.url.startsWith('https://deraride.local') ||
          request.url.startsWith('https://unpkg.com') ||
          request.url.startsWith('https://tile.openstreetmap.org')
        )}
      />
    </View>
  );
}
