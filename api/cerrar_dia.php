<?php
/**
 * POST /api/cerrar_dia.php
 * Guarda el balance del periodo en curso como snapshot en `cierres_dia`.
 * La deuda_resultante queda como deuda_inicial de la proxima jornada hasta
 * que una ganancia la cubra. El calculo es el mismo de balance.php
 * (balance_lib.php), asi lo que ves en pantalla es lo que se guarda.
 */
require_once __DIR__ . '/balance_lib.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    json_error('Método no permitido', 405);
}

$pdo = get_db();

try {
    $pdo->beginTransaction();

    $b = calcular_balance($pdo);

    $stmt = $pdo->prepare("
        INSERT INTO cierres_dia
            (fecha, deuda_inicial, total_ventas, total_costos_insumos, total_compras, ganancia_dia, balance_real, deuda_resultante)
        VALUES (CURDATE(), ?, ?, ?, ?, ?, ?, ?)
    ");
    $stmt->execute([
        $b['deuda_inicial'], $b['total_ventas'], $b['total_costos_insumos'],
        $b['total_compras'], $b['ganancia_dia'], $b['balance_real'], $b['deuda_resultante'],
    ]);

    $pdo->commit();
    json_response(['ok' => true] + $b);

} catch (Throwable $e) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    json_error('Error al cerrar el día', 500, $e->getMessage());
}
