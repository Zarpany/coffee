<?php
/**
 * GET /api/productos.php
 * Devuelve:
 * - productos: catálogo de venta con costo unitario dinámico (por receta)
 *   y su color (fondo/acento en hex, vía JOIN con `colores`) para pintar
 *   su botón en el frontend sin ninguna clase CSS por producto.
 * - inventario: stock actual de insumos trackeados
 * - insumos_compra: catálogo de insumos de compra a precio fijo, para
 *   pintar la grilla de "Insumos recurrentes" en la pestaña Compras SIN
 *   hardcodear nada en el frontend — agregar un insumo nuevo aquí en la
 *   base (tabla `productos`, tipo='compra') lo hace aparecer solo.
 *   EXCLUYE 'lote_pan': ese insumo tiene su propio modal de cantidad y
 *   precio variables (ver PanBatchModal en el frontend) y sigue siendo
 *   un caso especial fijo en el código, no uno de precio fijo genérico.
 *
 * Escalabilidad: agregar un producto de venta nuevo en `productos`
 * (con un color_id existente en `colores`, o creando uno nuevo) y su
 * receta en `recetas` lo hace aparecer completo — grilla, color y
 * costo unitario — sin tocar ni recompilar ningún archivo de código.
 * Lo mismo para un insumo de compra nuevo con su `rendimiento_compra`.
 */
require_once __DIR__ . '/db.php';

$pdo = get_db();

// Productos de venta, con su color (fondo/acento) vía JOIN con `colores`.
// LEFT JOIN: si un producto no tiene color_id asignado, fondo/acento
// vienen NULL y el frontend aplica su propio color por defecto.
$productosVenta = $pdo->query("
    SELECT p.id, p.clave, p.nombre, p.emoji, p.precio, c.fondo, c.acento
    FROM productos p
    LEFT JOIN colores c ON c.id = p.color_id
    WHERE p.tipo = 'venta'
")->fetchAll();

// Inventario de insumos trackeados (join con productos para nombre)
$inventario = $pdo->query("
    SELECT p.clave, p.nombre, p.emoji, i.stock_actual, i.stock_minimo
    FROM inventario i
    INNER JOIN productos p ON p.id = i.producto_id
")->fetchAll();

// Precio e insumo de compra (para calcular costo unitario por receta)
$costosInsumo = $pdo->query("
    SELECT p.clave, p.precio AS precio_base, p.rendimiento_compra
    FROM productos p
    WHERE p.tipo = 'compra'
")->fetchAll();
$costoPorClave = [];
$rendimientoPorClave = [];
foreach ($costosInsumo as $c) {
    $costoPorClave[$c['clave']] = (int)$c['precio_base'];
    $rendimientoPorClave[$c['clave']] = $c['rendimiento_compra'] !== null ? (int)$c['rendimiento_compra'] : null;
}

// Insumos de compra NORMALES (productos.especial = 0): boton de precio fijo.
// fondo/acento: si el insumo tiene color_id en la base, su boton se pinta con ese color.
$insumosCompra = $pdo->query("
    SELECT p.clave, p.nombre, p.emoji, p.precio, c.fondo, c.acento
    FROM productos p
    LEFT JOIN colores c ON c.id = p.color_id
    WHERE p.tipo = 'compra' AND p.especial = 0
    ORDER BY p.id ASC
")->fetchAll();
foreach ($insumosCompra as &$ins) {
    $ins['precio'] = (int)$ins['precio'];
}
unset($ins);

// Insumos de compra ESPECIALES (productos.especial = 1, ej. pan y pastel): la
// persona escribe cuanto gasto y cuantas unidades trajo. Aqui van los datos de
// la tarjeta: ultima compra (precio / rendimiento_compra) y stock actual.
$stockPorClave = [];
foreach ($inventario as $i) {
    $stockPorClave[$i['clave']] = (int)$i['stock_actual'];
}
$insumosEspeciales = $pdo->query("
    SELECT p.clave, p.nombre, p.emoji, p.precio, p.rendimiento_compra, c.fondo, c.acento
    FROM productos p
    LEFT JOIN colores c ON c.id = p.color_id
    WHERE p.tipo = 'compra' AND p.especial = 1
    ORDER BY p.id ASC
")->fetchAll();
foreach ($insumosEspeciales as &$esp) {
    $esp['precio'] = (int)$esp['precio'];
    $esp['rendimiento_compra'] = $esp['rendimiento_compra'] !== null ? (int)$esp['rendimiento_compra'] : null;
    // el pan se vende directo: su stock esta en el producto 'pan'
    $claveStock = $esp['clave'] === 'lote_pan' ? 'pan' : $esp['clave'];
    $esp['stock'] = $stockPorClave[$claveStock] ?? 0;
}
unset($esp);

// Recetas por producto de venta, para calcular costo unitario dinámico
$recetas = $pdo->query("
    SELECT pv.clave AS producto_clave, pi.clave AS insumo_clave, r.cantidad_consumida
    FROM recetas r
    INNER JOIN productos pv ON pv.id = r.producto_venta_id
    INNER JOIN productos pi ON pi.id = r.insumo_id
")->fetchAll();

// Costo por porción = precio de compra del insumo ÷ su rendimiento_compra
// (ambos ya vienen de la base, no hay ningún número hardcodeado aquí)
$costoUnitario = [];
foreach ($recetas as $r) {
    $insumo = $r['insumo_clave'];
    $rendimiento = $rendimientoPorClave[$insumo] ?? 1;
    $precioBase = $costoPorClave[$insumo] ?? 0;
    $costoPorPorcion = $rendimiento > 0 ? $precioBase / $rendimiento : 0;
    $costoUnitario[$r['producto_clave']] = ($costoUnitario[$r['producto_clave']] ?? 0)
        + $costoPorPorcion * (int)$r['cantidad_consumida'];
}

// El pan suelto no tiene receta: su costo estimado sale de la ultima compra del lote
if (!isset($costoUnitario['pan']) && isset($costoPorClave['lote_pan'])) {
    $r = $rendimientoPorClave['lote_pan'] ?: 1;
    $costoUnitario['pan'] = $costoPorClave['lote_pan'] / $r;
}

foreach ($productosVenta as &$p) {
    $p['precio'] = (int)$p['precio'];
    $p['costo_unitario'] = isset($costoUnitario[$p['clave']]) ? round($costoUnitario[$p['clave']]) : 0;
}
unset($p);

json_response([
    'productos'      => $productosVenta,
    'inventario'     => $inventario,
    'insumos_compra' => $insumosCompra,
    'insumos_especiales' => $insumosEspeciales,
]);
