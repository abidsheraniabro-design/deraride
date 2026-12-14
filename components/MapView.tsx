import React from 'react';
import { Text, View } from 'react-native';
import MapViewNative, { Marker, Polyline, UrlTile, type Region } from 'react-native-maps';
import type { Coordinates } from '@/lib/location';
export function MapView({ center, driver, drop, route, onPress }: { center: Coordinates; driver?: Coordinates; drop?: Coordinates; route?: Coordinates[]; onPress?: (c: Coordinates) => void }) {
  const region: Region = { latitude: center.latitude, longitude: center.longitude, latitudeDelta: 0.04, longitudeDelta: 0.04 };
  return <View style={{ flex: 1 }}>
    <MapViewNative style={{ flex: 1 }} initialRegion={region} mapType="none" onPress={e => onPress?.({ latitude: e.nativeEvent.coordinate.latitude, longitude: e.nativeEvent.coordinate.longitude })} showsUserLocation>
      <UrlTile urlTemplate="https://tile.openstreetmap.org/{z}/{x}/{y}.png" maximumZ={19} flipY={false} />
      <Marker coordinate={{ latitude: center.latitude, longitude: center.longitude }} title="Pickup" pinColor="#1f8a70" />
      {drop && <Marker coordinate={{ latitude: drop.latitude, longitude: drop.longitude }} title="Drop-off" pinColor="#264653" />}
      {driver && <Marker coordinate={{ latitude: driver.latitude, longitude: driver.longitude }} title="Driver" pinColor="#e76f51" />}
      {route && <Polyline coordinates={route} strokeColor="#1f8a70" strokeWidth={4} />}
    </MapViewNative>
    <Text style={{ position: 'absolute', bottom: 6, left: 8, backgroundColor: 'rgba(255,255,255,0.85)', paddingHorizontal: 6, paddingVertical: 3, fontSize: 11 }}>© OpenStreetMap contributors</Text>
  </View>;
}
