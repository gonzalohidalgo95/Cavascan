# `design.md` — CavaScan / Hermelinda – Almacén de vinos

Documento de diseño de producto, sistema visual y arquitectura técnica de **CavaScan**, la plataforma PWA de escaneo de etiquetas, gestión de inventario, catálogo público y Punto de Venta (POS) pensada para vinotecas y almacenes de bebidas (**Hermelinda – Almacén de vinos**).

---

## 1. Visión General del Producto

CavaScan unifica en una sola aplicación web instalable (PWA, mobile-first y desktop) todo el flujo operativo de una vinoteca:

1. **Escáner en vivo e importación de listas**: reconocimiento de etiquetas de botellas con cámara (Gemini API en servidor), detección de duplicados, captura en lote y extracción masiva desde listados o fotos.
2. **Inventario inteligente con subproductos (cepas)**: administración de vinos, destilados y bebidas por bodega, varietal, cosecha, volumen, código de barras y variantes (por ejemplo, distintas cepas de una misma línea), con marcado rápido de **Sin stock** tanto a nivel producto como subproducto.
3. **Caja / Punto de Venta (POS)**: cobro ágil en mostrador sin API fiscal externa, preparado para lector USB/Bluetooth/Serie/Cámara, impresoras térmicas de 80 mm / 58 mm (ESC/POS por Web Serial o diálogo de impresión), ticket no fiscal editable, descuentos individuales por producto (`%` o `$`), medios de pago múltiples y registro diario de caja.
4. **Catálogo público (`/catalogo`)**: vidriera online sin inicio de sesión para clientes, sincronizada desde una lista curada, con enlaces cortos, pedidos directos a WhatsApp y notificaciones push vía `ntfy`.
5. **Vinotecas y exportación**: enriquecimiento de precios/imágenes desde tiendas de referencia, copias de seguridad verificables en la nube y exportación a Excel, PDF y etiquetas imprimibles.

---

## 2. Sistema de Diseño Visual

### 2.1 Paleta de Colores (60-30-10)

| Rol | Token / Hex | Uso principal |
| :--- | :--- | :--- |
| **Lienzo neutro principal (60%)** | `#FAF8F5` | Fondo general de la aplicación e inputs en reposo |
| **Superficies estructurales (30%)** | `#FFFFFF` / `#F2EEE8` | Tarjetas principales, modales, controles segmentados |
| **Bordes sutiles** | `#E6DFD5` | Contornos hairline de 1px y divisores internos |
| **Texto principal y secundario** | `#171412` / `#6E655F` | Títulos, cuerpo de texto y metadatos discretos |
| **Acento primario (10%)** | `#7A1C2E` (hover `#9E2A3F`) | Botones principales (CTAs), pestaña activa, precios destacados |
| **Estados semánticos** | `#1E6B43` (`#ECFDF5`), `#B45309` (`#FFFBEB`), `#B91C1C` (`#FEF2F2`) | Confirmaciones/descuentos, avisos/sin stock, anulaciones/eliminación |

### 2.2 Tipografía y Disciplina Numérica

- **Display / Encabezados (`font-serif`)**: *Cormorant Garamond* (600, 700) con `text-wrap: balance`.
- **Interfaz y cuerpo (`font-sans`)**: *Plus Jakarta Sans* (400, 500, 600, 700).
- **Datos, códigos y precios (`font-mono tabular-nums`)**: *JetBrains Mono* (400, 500, 600) con cifras tabulares para alinear importes ARS, números de ticket (`#00001`), códigos de barras y totales de caja.

### 2.3 Principios de Interfaz

- **Zero-Pill Metadata**: los metadatos (varietal, cosecha, stock, código, descuentos aplicados) se muestran como texto limpio separado por `·` sin cápsulas decorativas innecesarias.
- **Ergonomía táctil**: botones principales e inputs con altura mínima de `36px–48px`, acciones en una sola línea (`whitespace-nowrap`) y diseño responsive adaptado a celular vertical y escritorio.
- **Impresión térmica dedicada**: hoja `@media print` (`body.pos-printing-receipt`) que oculta la UI general y renderiza exclusivamente `ThermalReceiptPreview` en `58mm` u `80mm` con alto contraste en negro puro.

---

## 3. Arquitectura Técnica

- **Frontend**: React 19 + TypeScript + Vite 8 + Tailwind CSS v4 (`@tailwindcss/vite`) + `lucide-react` + `motion`.
- **PWA / Offline**: `vite-plugin-pwa` con íconos dedicados (`192x192`, `512x512`, `maskable`), manifest en español y caché local en IndexedDB / `localStorage` para catálogo público, borrador de tickets, órdenes en espera y plantilla de impresión.
- **Backend (`server.ts`)**: Express serving both API routes and Vite middlewares (`tsx server.ts` en desarrollo, `node server.ts` en producción sobre puerto `3000`).
- **Base de datos y autenticación**: Firebase Authentication (Google Sign-In con verificación de email) y Cloud Firestore (`firebase-applet-config.json`).

### 3.1 Rutas de API del Servidor (`server.ts`)

| Endpoint | Método | Propósito |
| :--- | :--- | :--- |
| `/api/health` | `GET` | Verificación de estado del servidor |
| `/api/wine/scan` | `POST` | Análisis de etiqueta capturada por cámara con Gemini y extracción estructurada |
| `/api/wine/enrich` | `POST` | Búsqueda de precios e imágenes de botella en tiendas de referencia |
| `/api/wine/import-list` | `POST` | Extracción masiva de productos desde imagen/listado |
| `/api/wine/images` | `POST` | Búsqueda de fotos alternativas de producto |
| `/api/image-proxy` | `GET` | Proxy seguro de imágenes externas para visualización y exportación PDF |
| `/api/catalog/short-url` | `POST` | Generación de URL corta para compartir el catálogo público |

---

## 4. Módulos Funcionales

### 4.1 Escáner en Vivo e Inventario
- Modos de captura **continuo** y **lote de fotos** (`CameraScanner`), cola en segundo plano (`BackgroundScanJob`) y resolución interactiva de duplicados (`DuplicateConfirmModal`).
- Ficha detallada (`WineDetailModal`) con edición de campos, foto escaneada vs. foto de tienda, código de barras principal, gestión de **cepas / subproductos** (`variants[]`) con foto/precio/código propio e interruptor rápido de **Sin stock** (individual o por variante, además de gesto de deslizamiento en tarjetas).
- Impresión de etiquetas de góndola configurables (incluyendo variantes) y exportación a Excel/PDF (`exportUtils.ts`, `ExportModal.tsx`).

### 4.2 Caja / Punto de Venta (`PosView.tsx`)
- **Entrada optimizada**: al abrir **Caja / POS**, el cursor se posiciona automáticamente en el buscador (`searchInputRef`).
- **Vista compacta inicial**: cuando el buscador está vacío se muestran únicamente los **6 productos de mayor consumo** ordenados por cantidad vendida histórica; al escribir o escanear se muestran todas las coincidencias del catálogo.
- **Lectura de códigos**:
  - Lector físico USB / Bluetooth en modo teclado (HID keyboard-wedge listener global).
  - Escáner por puerto Serie (`Web Serial API`).
  - Lector por cámara del dispositivo (`BarcodeCameraModal`).
- **Ticket actual e ítems**:
  - Soporte para productos simples, variantes/cepas (`variantPickerWine`) e **ítem libre**.
  - Edición en línea de cantidad, precio unitario y **descuento individual por producto (`%` o `$` fijo)** con cálculo en tiempo real del bruto tachado, ahorro y neto (`computePosItemLineTotals`).
  - Descuento o recargo global adicional sobre el subtotal neto y tickets pausados **En espera** en `localStorage`.
- **Medios de pago**: `Efectivo` (con sugerencias de billetes y cálculo de vuelto), `Transferencia` (con copia rápida de Alias/CBU), `QR`, `Posnet Debito`, `Posnet Credito` y `Mixto` (hasta 5/6 tramos).
- **Impresión 80 mm / 58 mm (`posPrinter.ts`, `PosHardwareModal.tsx`, `ThermalReceiptPreview.tsx`)**:
  - Impresión directa ESC/POS por Web Serial o vía navegador.
  - Plantilla no fiscal totalmente editable (título, subtítulo, dirección, teléfono, CUIT/redes, leyenda legal, alias de transferencia, pie de página y toggles de visibilidad).
  - Copia en texto plano y envío directo por WhatsApp.
- **Registro de Ventas y Medios de Pago (`#pos-sales-register`, `PosEditSaleModal.tsx`)**:
  - Filtros por período (`Hoy`, `7 días`, `Este mes`, `Todo`), búsqueda por ticket/cliente/producto/comprobante y tarjetas interactivas de totalización por medio de pago.
  - **Editar cobro**: permite modificar cliente, notas, precios unitarios, descuentos individuales (`%`/`$`), ajuste global y medio(s) de pago.
  - **Anular** (estado terminal `voided`) y **Eliminar cobro** (con opción atómica para devolver las botellas al stock del inventario).

### 4.3 Catálogo Público (`/catalogo`)
- Renderizado desde `PublicCatalogView.tsx` leyendo `/publicCatalogs/{catalogId}` y `/publicCatalogs/{catalogId}/items`.
- Omite completamente datos internos (stock exacto, fuente de precio, email del dueño, ventas de caja).
- Permite navegar categorías, elegir cepas/subproductos, armar pedido y enviarlo por WhatsApp o disparar alerta en `ntfy`.

---

## 5. Modelo de Datos y Seguridad en Firestore

Definido de forma sincronizada entre `firebase-blueprint.json`, `firestore.rules`, `security_spec.md` y `firestore.rules.test.ts`:

| Colección / Ruta | Propósito | Control de acceso |
| :--- | :--- | :--- |
| `/users/{userId}` | Perfil del dueño (`role: 'owner'`) | Lectura/escritura aislada al `uid` autenticado con email verificado |
| `/wines/{wineId}` | Inventario maestro de vinos, stock, códigos y variantes | `ownerId == request.auth.uid` y email verificado |
| `/wineLists/{listId}` y `/entries/{wineId}` | Listados curados e integridad referencial | `ownerId == request.auth.uid` y validación de existencia en batch |
| `/backups/{backupId}` y `/records/{recordId}` | Instantáneas inmutables de respaldo | Solo dueño; `allow delete: if false` |
| `/publicCatalogs/{catalogId}` e `/items/{itemId}` | Vidriera pública sanitizada | Lectura pública si `published == true`; escritura solo dueño |
| `/posSales/{saleId}` | Comprobantes de Caja POS con ítems, descuentos individuales y pagos | Solo dueño (`ownerId == request.auth.uid`); permite edición en `completed`, anulación a `voided` y eliminación controlada |
| `/posConfigs/{userId}` | Plantilla de ticket 80mm/58mm y numerador secuencial | Solo dueño (`request.auth.uid == userId`) |

Todas las reglas validan tipos estrictos, longitudes máximas, listas de claves permitidas (`hasOnly`), límites de arrays y sellos de tiempo del servidor (`request.time`).
