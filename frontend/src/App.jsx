import { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import L from 'leaflet';
import {
  MapPin,
  Smartphone,
  Laptop,
  RefreshCw,
  Radio,
  Plus,
  Trash2,
  Battery,
  History,
  Link2,
  Check,
} from 'lucide-react';

const API = import.meta.env.VITE_API_URL || 'http://localhost:4001/api';

export default function App() {
  const [devices, setDevices] = useState([]);
  const [selectedDevice, setSelectedDevice] = useState(null);
  const [historyPoints, setHistoryPoints] = useState([]);
  const [copiedCode, setCopiedCode] = useState('');

  const [newDevice, setNewDevice] = useState({
    device_code: '',
    device_type: 'LAPTOP',
    brand_model: '',
    serial_or_imei: '',
    assigned_to: '',
    phone_number: '',
  });

  // Baliza móvil desde el navegador (se precarga con ?code=... si viene en la URL)
  const [beaconCode, setBeaconCode] = useState('');
  const [isBeaconing, setIsBeaconing] = useState(false);
  const [beaconMsg, setBeaconMsg] = useState('');

  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const markersLayerRef = useRef(null);
  const routeLayerRef = useRef(null);

  // Leer ?code=CEL-STS-01 al cargar la página
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const codeFromUrl = params.get('code')?.trim().toUpperCase();
    if (codeFromUrl) {
      setBeaconCode(codeFromUrl);
      setBeaconMsg(`Código cargado desde enlace: ${codeFromUrl}. Pulsa "Iniciar Rastreo" para transmitir.`);
    }
  }, []);

  const loadDevices = async () => {
    try {
      const { data } = await axios.get(`${API}/devices`);
      setDevices(data);
    } catch (err) {
      console.error('Error cargando flota:', err);
    }
  };

  useEffect(() => {
    loadDevices();
    const interval = setInterval(loadDevices, 8000);
    return () => clearInterval(interval);
  }, []);

  // Cargar historial de ruta cuando se selecciona un equipo de la lista
  useEffect(() => {
    if (!selectedDevice) {
      setHistoryPoints([]);
      return;
    }
    axios
      .get(`${API}/devices/${selectedDevice.id}/history`)
      .then((res) => setHistoryPoints(res.data))
      .catch(() => setHistoryPoints([]));
  }, [selectedDevice, devices]);

  // Inicializar mapa centrado en Bogotá
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const map = L.map(mapContainerRef.current).setView([4.6533, -74.0836], 12);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    markersLayerRef.current = L.layerGroup().addTo(map);
    routeLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
  }, []);

  // Actualizar marcadores y ruta en tiempo real
  useEffect(() => {
    if (!markersLayerRef.current || !routeLayerRef.current || !mapRef.current) return;
    const layer = markersLayerRef.current;
    const routeLayer = routeLayerRef.current;
    layer.clearLayers();
    routeLayer.clearLayers();

    const bounds = [];
    devices.forEach((dev) => {
      if (dev.latitude != null && dev.longitude != null) {
        bounds.push([dev.latitude, dev.longitude]);
        const online = dev.live_status === 'ONLINE';

        const marker = L.circleMarker([dev.latitude, dev.longitude], {
          radius: 11,
          fillColor: online ? '#10b981' : '#ef4444',
          color: '#ffffff',
          weight: 2.5,
          opacity: 1,
          fillOpacity: 0.95,
        });

        const hora = dev.last_seen ? new Date(dev.last_seen).toLocaleTimeString('es-CO') : 'Sin señal';
        marker.bindPopup(`
          <div style="color:#0f172a;font-family:system-ui;min-width:190px;line-height:1.45">
            <strong style="font-size:14px">${dev.brand_model}</strong><br/>
            <span style="color:#475569">Código: ${dev.device_code} (${dev.device_type})</span><br/>
            ${dev.serial_or_imei ? `Serial/IMEI: <b>${dev.serial_or_imei}</b><br/>` : ''}
            Responsable: <b>${dev.assigned_to || 'Sin asignar'}</b><br/>
            Estado: <b style="color:${online ? '#059669' : '#dc2626'}">${dev.live_status}</b><br/>
            Batería: <b>${dev.battery_level != null ? dev.battery_level + '%' : 'N/A'}</b><br/>
            Último reporte: ${hora}
          </div>
        `);
        marker.addTo(layer);
      }
    });

    if (selectedDevice && historyPoints.length > 1) {
      const latlngs = historyPoints.map((p) => [p.latitude, p.longitude]);
      L.polyline(latlngs, { color: '#38bdf8', weight: 3, dashArray: '6, 6' }).addTo(routeLayer);
    }

    if (selectedDevice?.latitude && selectedDevice?.longitude) {
      mapRef.current.setView([selectedDevice.latitude, selectedDevice.longitude], 16);
    } else if (bounds.length > 0) {
      mapRef.current.fitBounds(bounds, { padding: [50, 50], maxZoom: 15 });
    }
  }, [devices, selectedDevice, historyPoints]);

  // Transmitir ubicación desde celular/navegador
  useEffect(() => {
    if (!isBeaconing || !beaconCode.trim()) return;

    const sendPing = () => {
      if (!navigator.geolocation) {
        setBeaconMsg('Navegador sin soporte GPS.');
        return;
      }
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          try {
            let batPct = null;
            if (navigator.getBattery) {
              const bat = await navigator.getBattery();
              batPct = Math.round(bat.level * 100);
            }
            await axios.post(`${API}/ping`, {
              device_code: beaconCode.trim().toUpperCase(),
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
              accuracy: Math.round(pos.coords.accuracy),
              battery_level: batPct,
            });
            setBeaconMsg(
              `Transmitiendo ${beaconCode.trim().toUpperCase()}: (${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)}) — ${new Date().toLocaleTimeString('es-CO')}`
            );
            loadDevices();
          } catch {
            setBeaconMsg('Error conectando con el servidor GPS (puerto 4001).');
          }
        },
        (err) => setBeaconMsg(`Error GPS: ${err.message}`),
        { enableHighAccuracy: true }
      );
    };

    sendPing();
    const timer = setInterval(sendPing, 10000);
    return () => clearInterval(timer);
  }, [isBeaconing, beaconCode]);

  const buildDeviceUrl = (code) => {
    const base = `${window.location.origin}${window.location.pathname}`;
    return `${base}?code=${encodeURIComponent(code.trim().toUpperCase())}`;
  };

  const handleCopyDeviceLink = async (e, code) => {
    e.stopPropagation();
    const url = buildDeviceUrl(code);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedCode(code);
      setTimeout(() => setCopiedCode(''), 2000);
    } catch {
      prompt('Copia este enlace directo para el dispositivo:', url);
    }
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    try {
      await axios.post(`${API}/devices`, newDevice);
      setNewDevice({
        device_code: '',
        device_type: 'LAPTOP',
        brand_model: '',
        serial_or_imei: '',
        assigned_to: '',
        phone_number: '',
      });
      loadDevices();
    } catch (err) {
      alert(err.response?.data?.error || 'Error registrando equipo');
    }
  };

  const handleDelete = async (id) => {
    if (!confirm('¿Eliminar este equipo del monitoreo?')) return;
    await axios.delete(`${API}/devices/${id}`);
    if (selectedDevice?.id === id) setSelectedDevice(null);
    loadDevices();
  };

  const onlineCount = devices.filter((d) => d.live_status === 'ONLINE').length;
  const activePreviewUrl = buildDeviceUrl(beaconCode || 'CEL-STS-01');

  return (
    <div style={{ fontFamily: 'system-ui, sans-serif', background: '#090d16', color: '#f8fafc', minHeight: '100vh', padding: '20px' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #1e293b', paddingBottom: '14px', marginBottom: '20px', flexWrap: 'wrap', gap: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <MapPin size={26} color="#10b981" />
          <div>
            <h1 style={{ margin: 0, fontSize: '20px', color: '#f8fafc' }}>STS GPS Tracker — Monitoreo de Flota en Vivo</h1>
            <span style={{ fontSize: '12px', color: '#94a3b8' }}>Soluciones Técnicas Shinobi · Rastreo independiente de Laptops y Celulares</span>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <span style={{ background: '#064e3b', color: '#6ee7b7', padding: '6px 12px', borderRadius: '999px', fontSize: '13px', fontWeight: 'bold' }}>
            {onlineCount} En Línea / {devices.length} Total
          </span>
          <button onClick={loadDevices} style={btnSecondary}>
            <RefreshCw size={15} /> Refrescar
          </button>
        </div>
      </header>

      <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr', gap: '20px' }}>
        {/* COLUMNA IZQUIERDA: MAPA + BALIZA MÓVIL */}
        <div style={cardStyle}>
          <div ref={mapContainerRef} style={{ height: '480px', width: '100%', borderRadius: '10px', overflow: 'hidden', border: '1px solid #334155' }} />

          <div style={{ marginTop: '16px', padding: '14px', borderRadius: '10px', background: '#020617', border: '1px solid #1e293b' }}>
            <div style={{ fontWeight: 'bold', fontSize: '14px', color: '#38bdf8', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Radio size={16} /> Modo Baliza GPS (Reportar ubicación desde este Celular / Navegador)
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <input
                placeholder="Código del celular o laptop (ej. CEL-STS-01)"
                value={beaconCode}
                onChange={(e) => setBeaconCode(e.target.value)}
                style={inputStyle}
              />
              <button
                type="button"
                onClick={() => setIsBeaconing(!isBeaconing)}
                style={{ ...btnPrimary, background: isBeaconing ? '#dc2626' : '#059669', whiteSpace: 'nowrap' }}
              >
                {isBeaconing ? 'Detener Rastreo' : 'Iniciar Rastreo'}
              </button>
            </div>
            <div style={{ fontSize: '11px', color: '#94a3b8', marginTop: '8px', wordBreak: 'break-all' }}>
              Enlace directo para este código: <span style={{ color: '#38bdf8' }}>{activePreviewUrl}</span>
            </div>
            {beaconMsg && <div style={{ fontSize: '12px', color: '#10b981', marginTop: '6px' }}>{beaconMsg}</div>}
          </div>
        </div>

        {/* COLUMNA DERECHA: ALTA Y LISTA DE EQUIPOS */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <form onSubmit={handleCreate} style={cardStyle}>
            <h2 style={{ marginTop: 0, fontSize: '16px', color: '#e2e8f0' }}>Registrar Laptop o Celular STS</h2>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <input placeholder="Código (ej. LAP-STS-01)" value={newDevice.device_code} onChange={(e) => setNewDevice({ ...newDevice, device_code: e.target.value })} style={inputStyle} required />
              <select value={newDevice.device_type} onChange={(e) => setNewDevice({ ...newDevice, device_type: e.target.value })} style={inputStyle}>
                <option value="LAPTOP">Laptop Windows</option>
                <option value="CELULAR">Celular Corporativo</option>
              </select>
            </div>
            <input placeholder="Marca y Modelo (ej. Lenovo ThinkPad / Samsung A54)" value={newDevice.brand_model} onChange={(e) => setNewDevice({ ...newDevice, brand_model: e.target.value })} style={{ ...inputStyle, marginTop: '8px' }} required />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginTop: '8px' }}>
              <input placeholder="Serial de fábrica o IMEI" value={newDevice.serial_or_imei} onChange={(e) => setNewDevice({ ...newDevice, serial_or_imei: e.target.value })} style={inputStyle} />
              <input placeholder="Técnico asignado" value={newDevice.assigned_to} onChange={(e) => setNewDevice({ ...newDevice, assigned_to: e.target.value })} style={inputStyle} />
            </div>
            <button type="submit" style={{ ...btnPrimary, width: '100%', marginTop: '10px' }}><Plus size={16} /> Guardar en Base de Datos</button>
          </form>

          <div style={cardStyle}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
              <h2 style={{ margin: 0, fontSize: '16px', color: '#e2e8f0' }}>Dispositivos Monitoreados ({devices.length})</h2>
              {selectedDevice && (
                <button onClick={() => setSelectedDevice(null)} style={{ background: 'transparent', border: 'none', color: '#38bdf8', cursor: 'pointer', fontSize: '12px' }}>
                  Ver todos en mapa
                </button>
              )}
            </div>

            <div style={{ maxHeight: '320px', overflowY: 'auto' }}>
              {devices.length === 0 ? (
                <p style={{ color: '#94a3b8', fontSize: '14px' }}>Registra tu primera laptop o celular arriba.</p>
              ) : (
                devices.map((d) => {
                  const online = d.live_status === 'ONLINE';
                  const isSelected = selectedDevice?.id === d.id;
                  const isCopied = copiedCode === d.device_code;
                  return (
                    <div
                      key={d.id}
                      onClick={() => setSelectedDevice(d)}
                      style={{
                        padding: '10px',
                        borderRadius: '8px',
                        marginBottom: '8px',
                        cursor: 'pointer',
                        background: isSelected ? '#1e293b' : '#0f172a',
                        border: isSelected ? '1px solid #38bdf8' : '1px solid #1e293b',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '8px',
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 'bold', fontSize: '14px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          {d.device_type === 'CELULAR' ? <Smartphone size={15} color="#38bdf8" /> : <Laptop size={15} color="#38bdf8" />}
                          {d.brand_model}
                          <span style={{ fontSize: '12px', color: '#94a3b8' }}>({d.device_code})</span>
                        </div>
                        <div style={{ fontSize: '12px', color: '#94a3b8', marginTop: '3px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <span>{d.assigned_to || 'Sin asignar'}</span>
                          {d.battery_level != null && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                              <Battery size={13} /> {d.battery_level}%
                            </span>
                          )}
                          {isSelected && historyPoints.length > 0 && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', color: '#38bdf8' }}>
                              <History size={13} /> {historyPoints.length} pts
                            </span>
                          )}
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span style={{
                          padding: '3px 8px',
                          borderRadius: '999px',
                          fontSize: '11px',
                          fontWeight: 'bold',
                          background: online ? '#064e3b' : '#7f1d1d',
                          color: online ? '#6ee7b7' : '#fca5a5',
                        }}>
                          {d.live_status}
                        </span>
                        <button
                          type="button"
                          title="Copiar enlace directo del equipo"
                          onClick={(e) => handleCopyDeviceLink(e, d.device_code)}
                          style={{ background: '#1e293b', border: '1px solid #334155', color: isCopied ? '#10b981' : '#38bdf8', borderRadius: '6px', padding: '4px 6px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}
                        >
                          {isCopied ? <Check size={14} /> : <Link2 size={14} />}
                        </button>
                        <button
                          type="button"
                          title="Eliminar equipo"
                          onClick={(e) => { e.stopPropagation(); handleDelete(d.id); }}
                          style={{ background: 'transparent', border: 'none', color: '#64748b', cursor: 'pointer' }}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

const cardStyle = { background: '#111827', padding: '18px', borderRadius: '12px', border: '1px solid #1e293b' };
const inputStyle = { width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid #334155', background: '#090d16', color: '#f8fafc', boxSizing: 'border-box' };
const btnPrimary = { background: '#0284c7', color: '#fff', border: 'none', padding: '10px 16px', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' };
const btnSecondary = { background: '#1e293b', color: '#f8fafc', border: '1px solid #334155', padding: '8px 14px', borderRadius: '8px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '6px' };