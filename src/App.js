import React, { useState, useRef, useCallback, useEffect } from 'react';
import { GoogleMap, Marker, Polyline, useJsApiLoader } from '@react-google-maps/api';

const mapContainerStyle = { width: '100%', height: '600px', borderRadius: '8px' };
const defaultCenter = { lat: 47.6101, lng: -122.2015 }; 

export default function App() {
  const [isConnected, setIsConnected] = useState(false);
  const [isMocking, setIsMocking] = useState(false);
  
  // 1. NEW: Store an array of ALL coordinates, not just one!
  const [fireHistory, setFireHistory] = useState([]); 
  const [currentCenter, setCurrentCenter] = useState(defaultCenter);
  
  const rxBufferRef = useRef(new Uint8Array(0));
  const readerRef = useRef(null);
  const mockIntervalRef = useRef(null);
  
  const { isLoaded } = useJsApiLoader({
    id: 'google-map-script',
    googleMapsApiKey: process.env.REACT_APP_GOOGLE_MAPS_API_KEY 
  });

  // --- MAVLink Parser ---
  const processBuffer = useCallback(() => {
    let buffer = rxBufferRef.current;
    
    while (buffer.length >= 12) {
      if (buffer[0] !== 0xFD) { 
        buffer = buffer.slice(1);
        continue;
      }
      
      const payloadLen = buffer[1];
      const packetLen = payloadLen + 12; 
      
      if (buffer.length < packetLen) break; 
      
      const msgId = buffer[7] | (buffer[8] << 8) | (buffer[9] << 16);
      
      if (msgId === 33 && payloadLen >= 28) {
        const dataView = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
        
        const latInt = dataView.getInt32(14, true); 
        const lonInt = dataView.getInt32(18, true);
        const latDec = latInt / 10000000.0;
        const lonDec = lonInt / 10000000.0;
        
        if (latDec !== 0 && lonDec !== 0) {
          const newLocation = { lat: latDec, lng: lonDec };
          
          // 2. NEW: Add the new coordinate to the end of our existing list
          setFireHistory(prevHistory => [...prevHistory, newLocation]);
          // Keep the map centered on the newest data point
          setCurrentCenter(newLocation);
        }
      }
      buffer = buffer.slice(packetLen); 
    }
    
    rxBufferRef.current = buffer;
  }, []);

  // --- Real Hardware Connection (LR900-F) ---
  const connectSerial = async () => {
    try {
      const port = await navigator.serial.requestPort();
      await port.open({ baudRate: 57600 }); 
      setIsConnected(true);
      
      const reader = port.readable.getReader();
      readerRef.current = reader;
      
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        
        const tempBuffer = new Uint8Array(rxBufferRef.current.length + value.length);
        tempBuffer.set(rxBufferRef.current);
        tempBuffer.set(value, rxBufferRef.current.length);
        rxBufferRef.current = tempBuffer;
        
        processBuffer();
      }
    } catch (error) {
      console.error("Serial connection error:", error);
    } finally {
      if (readerRef.current) {
        try { readerRef.current.releaseLock(); } catch(e) {}
      }
      setIsConnected(false);
    }
  };

  // --- Hardware-Free Mock Simulator ---
  const toggleMockData = () => {
    if (isMocking) {
      clearInterval(mockIntervalRef.current);
      setIsMocking(false);
      return;
    }
    
    // Clear the map when starting a new simulation
    setFireHistory([]); 
    setIsMocking(true);
    
    let mockLat = 47.6101;
    let mockLon = -122.2015;

    mockIntervalRef.current = setInterval(() => {
      // Simulate fire spreading (scattering slightly)
      mockLat += (Math.random() * 0.0002) - 0.00005; 
      mockLon += (Math.random() * 0.0002) - 0.00005;

      const latInt = Math.round(mockLat * 10000000);
      const lonInt = Math.round(mockLon * 10000000);
      
      const mockPacket = new Uint8Array(40);
      mockPacket[0] = 0xFD; 
      mockPacket[1] = 28;   
      mockPacket[7] = 33;   
      
      const dataView = new DataView(mockPacket.buffer);
      dataView.setInt32(14, latInt, true); 
      dataView.setInt32(18, lonInt, true); 
      
      const tempBuffer = new Uint8Array(rxBufferRef.current.length + mockPacket.length);
      tempBuffer.set(rxBufferRef.current);
      tempBuffer.set(mockPacket, rxBufferRef.current.length);
      rxBufferRef.current = tempBuffer;
      
      processBuffer();
    }, 1500); 
  };

  useEffect(() => {
    return () => clearInterval(mockIntervalRef.current);
  }, []);

  return (
    <div style={{ padding: '20px', maxWidth: '900px', margin: '0 auto', fontFamily: 'sans-serif' }}>
      <h1 style={{ color: '#d9534f' }}>🔥 Wildfire Response Dashboard</h1>
      
      <div style={{ display: 'flex', gap: '15px', marginBottom: '20px' }}>
        <button 
          onClick={connectSerial} 
          disabled={isConnected || isMocking}
          style={{ padding: '12px 20px', backgroundColor: isConnected ? '#aaa' : '#0275d8', color: 'white', border: 'none', borderRadius: '5px', cursor: 'pointer', fontSize: '16px' }}
        >
          {isConnected ? "📡 LR900-F Connected" : "🔌 Connect LR900-F (USB)"}
        </button>
        <button 
          onClick={toggleMockData}
          disabled={isConnected}
          style={{ padding: '12px 20px', backgroundColor: isMocking ? '#d9534f' : '#5cb85c', color: 'white', border: 'none', borderRadius: '5px', cursor: 'pointer', fontSize: '16px' }}
        >
          {isMocking ? "🛑 Stop Simulator" : "🧪 Start Mock Simulator"}
        </button>
      </div>

      <div style={{ backgroundColor: '#f4f4f4', padding: '15px', borderRadius: '8px', marginBottom: '20px', border: '1px solid #ddd' }}>
        <p style={{ margin: '0 0 10px 0', fontSize: '18px' }}>
          <strong>📍 Total Fires Detected:</strong> {fireHistory.length}
        </p>
      </div>

      {isLoaded ? (
        <GoogleMap mapContainerStyle={mapContainerStyle} center={currentCenter} zoom={16}>
          
          {/* 3. NEW: Loop through our array and draw a marker for every single coordinate */}
          {fireHistory.map((position, index) => (
            <Marker 
              key={index} 
              position={position} 
              label="🔥" 
            />
          ))}

          {/* 4. NEW: Draw a line connecting all the points! */}
          <Polyline 
            path={fireHistory} 
            options={{ strokeColor: '#FF0000', strokeOpacity: 0.8, strokeWeight: 3 }}
          />

        </GoogleMap>
      ) : (
        <p>Loading Google Maps API...</p>
      )}
    </div>
  );
}