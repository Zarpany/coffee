<?php
/**
 * POST /api/estadisticas.php   { "mes": "2026-11" }     (tambien acepta GET ?mes=2026-11)
 *
 * Datos para la pantalla de estadisticas (el boton del reloj):
 *  - meses:     meses con datos, para el selector
 *  - resumen:   ventas, compras, ganancia, margen y promedios de las jornadas CERRADAS del mes
 *  - jornadas:  una fila por cierre de dia del mes (ganancias de los dias anteriores)
 *  - productos: ranking de productos de venta por unidades vendidas en el mes
 *               (de menos a mas, incluye los que no vendieron nada)
 *  - historico: totales de todas las jornadas cerradas
 *
 * Los cierres vacios (sin ventas ni compras) se ignoran. Si no se manda `mes`,
 * se usa el mas reciente con datos.
 */
require_once __DIR__ . '/db.php';

$pdo = get_db();

$mes = $_GET['mes'] ?? null;
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $body = get_json_body();
    $mes = $body['mes'] ?? $mes;
}

try {
    // Meses con datos (cierres o ventas), del mas reciente al mas antiguo
    $meses = $pdo->query("
        SELECT mes FROM (
            SELECT DATE_FORMAT(fecha, '%Y-%m') AS mes FROM cierres_dia
            UNION
            SELECT DATE_FORMAT(fecha_hora, '%Y-%m') AS mes FROM ventas
        ) t
        ORDER BY mes DESC
    ")->fetchAll(PDO::FETCH_COLUMN);

    if (!is_string($mes) || !preg_match('/^\d{4}-(0[1-9]|1[0-2])$/', $mes)) {
        $mes = count($meses) > 0 ? $meses[0] : date('Y-m');
    }
    $ini = $mes . '-01';
    $fin = date('Y-m-d', strtotime($ini . ' +1 month'));

    // Jornadas cerradas del mes
    $stmt = $pdo->prepare("
        SELECT id, fecha, deuda_inicial, total_ventas, total_compras, ganancia_dia, balance_real, deuda_resultante
        FROM cierres_dia
        WHERE fecha >= :ini AND fecha < :fin
          AND NOT (total_ventas = 0 AND total_compras = 0)
        ORDER BY fecha DESC, id DESC
    ");
    $stmt->execute(['ini' => $ini, 'fin' => $fin]);
    $jornadas = $stmt->fetchAll();
    foreach ($jornadas as &$j) {
        foreach (['id', 'deuda_inicial', 'total_ventas', 'total_compras', 'ganancia_dia', 'balance_real', 'deuda_resultante'] as $k) {
            $j[$k] = (int)$j[$k];
        }
    }
    unset($j);

    $n = count($jornadas);
    $ventas = 0; $compras = 0; $ganancia = 0; $perdidas = 0;
    $mejor = null; $peor = null;
    foreach ($jornadas as $j) {
        $ventas   += $j['total_ventas'];
        $compras  += $j['total_compras'];
        $ganancia += $j['ganancia_dia'];
        if ($j['ganancia_dia'] < 0) $perdidas++;
        if ($mejor === null || $j['ganancia_dia'] > $mejor['ganancia_dia']) $mejor = $j;
        if ($peor === null  || $j['ganancia_dia'] < $peor['ganancia_dia'])  $peor = $j;
    }
    $resumen = [
        'jornadas'          => $n,
        'ventas'            => $ventas,
        'compras'           => $compras,
        'ganancia'          => $ganancia,
        'margen_pct'        => $ventas > 0 ? round(100 * $ganancia / $ventas, 1) : 0,
        'promedio_ventas'   => $n > 0 ? (int)round($ventas / $n) : 0,
        'promedio_ganancia' => $n > 0 ? (int)round($ganancia / $n) : 0,
        'jornadas_perdida'  => $perdidas,
        'mejor' => $mejor ? ['fecha' => $mejor['fecha'], 'ganancia' => $mejor['ganancia_dia']] : null,
        'peor'  => $peor  ? ['fecha' => $peor['fecha'],  'ganancia' => $peor['ganancia_dia']]  : null,
    ];

    // Ranking de productos de venta por unidades vendidas en el mes (de menos a mas)
    $stmt = $pdo->prepare("
        SELECT p.clave, p.nombre, p.emoji,
               COALESCE(SUM(v.cantidad), 0)    AS unidades,
               COALESCE(SUM(v.monto_total), 0) AS ingresos
        FROM productos p
        LEFT JOIN ventas v
               ON v.producto_id = p.id
              AND v.fecha_hora >= :ini AND v.fecha_hora < :fin
        WHERE p.tipo = 'venta'
        GROUP BY p.id, p.clave, p.nombre, p.emoji
        ORDER BY unidades ASC, p.nombre ASC
    ");
    $stmt->execute(['ini' => $ini, 'fin' => $fin]);
    $productos = $stmt->fetchAll();
    foreach ($productos as &$p) {
        $p['unidades'] = (int)$p['unidades'];
        $p['ingresos'] = (int)$p['ingresos'];
    }
    unset($p);

    // Historico de todas las jornadas cerradas
    $h = $pdo->query("
        SELECT COUNT(*) AS jornadas, COALESCE(SUM(total_ventas), 0) AS ventas,
               COALESCE(SUM(total_compras), 0) AS compras, COALESCE(SUM(ganancia_dia), 0) AS ganancia
        FROM cierres_dia
        WHERE NOT (total_ventas = 0 AND total_compras = 0)
    ")->fetch();
    $historico = [
        'jornadas' => (int)$h['jornadas'],
        'ventas'   => (int)$h['ventas'],
        'compras'  => (int)$h['compras'],
        'ganancia' => (int)$h['ganancia'],
    ];

    json_response([
        'mes'       => $mes,
        'meses'     => $meses,
        'resumen'   => $resumen,
        'jornadas'  => $jornadas,
        'productos' => $productos,
        'historico' => $historico,
    ]);

} catch (Throwable $e) {
    json_error('Error al calcular las estadísticas', 500, $e->getMessage());
}
