<?php
/**
 * Calculo unico del balance del periodo en curso (desde el ultimo cierre).
 * Lo usan balance.php y cerrar_dia.php, asi nunca pueden diferir entre si.
 *
 *   ganancia_dia = total_ventas - total_compras
 *   balance_real = ganancia_dia - deuda_inicial
 *
 * total_costos_insumos es SOLO informativo (costo estimado por receta) y no
 * entra en ninguna resta. Cada insumo se divide por su productos.rendimiento_compra
 * (columna de la base), no por numeros fijos en el codigo.
 */
require_once __DIR__ . '/db.php';

function calcular_balance(PDO $pdo): array {
    $ultimo = $pdo->query("SELECT deuda_resultante, cerrado_en FROM cierres_dia ORDER BY id DESC LIMIT 1")->fetch();
    $deudaInicial = $ultimo ? (int)$ultimo['deuda_resultante'] : 0;
    $desde = $ultimo ? $ultimo['cerrado_en'] : null;

    $params = $desde ? ['desde' => $desde] : [];
    $filtroV = $desde ? "WHERE v.fecha_hora > :desde" : "";
    $filtroC = $desde ? "WHERE fecha_hora > :desde" : "";

    $stmt = $pdo->prepare("SELECT COALESCE(SUM(v.monto_total), 0) FROM ventas v $filtroV");
    $stmt->execute($params);
    $totalVentas = (int)$stmt->fetchColumn();

    $stmt = $pdo->prepare("SELECT COALESCE(SUM(monto_total), 0) FROM compras $filtroC");
    $stmt->execute($params);
    $totalCompras = (int)$stmt->fetchColumn();

    // Costo estimado por receta: precio del insumo / rendimiento_compra de ese insumo
    $stmt = $pdo->prepare("
        SELECT COALESCE(SUM(
            r.cantidad_consumida * v.cantidad * i.precio /
            CASE WHEN i.rendimiento_compra > 0 THEN i.rendimiento_compra ELSE 1 END
        ), 0)
        FROM ventas v
        INNER JOIN recetas r ON r.producto_venta_id = v.producto_id
        INNER JOIN productos i ON i.id = r.insumo_id
        $filtroV
    ");
    $stmt->execute($params);
    $costos = (int)round((float)$stmt->fetchColumn());

    // El pan suelto no tiene receta: se estima con el costo unitario del ultimo lote comprado
    $lote = $pdo->query("SELECT precio, rendimiento_compra FROM productos WHERE clave = 'lote_pan'")->fetch();
    $costoPan = $lote ? ((int)$lote['precio'] / ((int)$lote['rendimiento_compra'] > 0 ? (int)$lote['rendimiento_compra'] : 1)) : 0;
    $stmt = $pdo->prepare("
        SELECT COALESCE(SUM(v.cantidad), 0)
        FROM ventas v
        INNER JOIN productos p ON p.id = v.producto_id
        WHERE p.clave = 'pan' " . ($desde ? "AND v.fecha_hora > :desde" : "")
    );
    $stmt->execute($params);
    $costos += (int)round(((int)$stmt->fetchColumn()) * $costoPan);

    $ganancia = $totalVentas - $totalCompras;
    $balance = $ganancia - $deudaInicial;

    return [
        'total_ventas'         => $totalVentas,
        'total_costos_insumos' => $costos,
        'total_compras'        => $totalCompras,
        'ganancia_dia'         => $ganancia,
        'deuda_inicial'        => $deudaInicial,
        'balance_real'         => $balance,
        'deuda_resultante'     => $balance < 0 ? abs($balance) : 0,
    ];
}
