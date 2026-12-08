<?php
/**
 * POST /api/anular.php   { "tipo": "venta" | "compra", "id": 123 }
 *
 * Borra una venta o una compra y REVIERTE su efecto en el inventario:
 *  - venta:  devuelve al stock lo que la receta habia descontado
 *            (y la unidad de pan si era pan suelto).
 *  - compra: quita del stock lo que la compra habia sumado
 *            (rendimiento_compra del insumo, o las unidades del lote de pan).
 *            Un "Otro gasto" sin insumo solo se borra.
 *
 * Solo se pueden borrar movimientos posteriores al ultimo cierre de dia:
 * los anteriores ya estan sumados en `cierres_dia` y borrarlos descuadraria
 * el historial.
 */
require_once __DIR__ . '/db.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    json_error('Método no permitido', 405);
}

$body = get_json_body();
$tipo = (string)($body['tipo'] ?? '');
$id   = (int)($body['id'] ?? 0);

if (!in_array($tipo, ['venta', 'compra'], true) || $id <= 0) {
    json_error('tipo (venta o compra) e id son requeridos', 422);
}

$pdo = get_db();

try {
    $pdo->beginTransaction();

    $desde = $pdo->query("SELECT cerrado_en FROM cierres_dia ORDER BY id DESC LIMIT 1")->fetchColumn();
    $sumarStock = $pdo->prepare("UPDATE inventario SET stock_actual = stock_actual + ? WHERE producto_id = ?");

    if ($tipo === 'venta') {
        $stmt = $pdo->prepare("
            SELECT v.id, v.producto_id, v.cantidad, v.fecha_hora, p.clave
            FROM ventas v INNER JOIN productos p ON p.id = v.producto_id
            WHERE v.id = ?
        ");
        $stmt->execute([$id]);
        $fila = $stmt->fetch();
        if (!$fila) { $pdo->rollBack(); json_error('La venta no existe', 404); }
        if ($desde && $fila['fecha_hora'] <= $desde) {
            $pdo->rollBack();
            json_error('Esa venta es de una jornada ya cerrada y no se puede borrar', 409);
        }

        $cant = (int)$fila['cantidad'];
        $stmt = $pdo->prepare("SELECT insumo_id, cantidad_consumida FROM recetas WHERE producto_venta_id = ?");
        $stmt->execute([$fila['producto_id']]);
        foreach ($stmt->fetchAll() as $ins) {
            $sumarStock->execute([(int)$ins['cantidad_consumida'] * $cant, $ins['insumo_id']]);
        }
        if ($fila['clave'] === 'pan') {
            $sumarStock->execute([$cant, $fila['producto_id']]);
        }

        $pdo->prepare("DELETE FROM ventas WHERE id = ?")->execute([$id]);

    } else {
        $stmt = $pdo->prepare("
            SELECT c.id, c.producto_id, c.cantidad, c.fecha_hora, p.tipo, p.especial, p.rendimiento_compra
            FROM compras c LEFT JOIN productos p ON p.id = c.producto_id
            WHERE c.id = ?
        ");
        $stmt->execute([$id]);
        $fila = $stmt->fetch();
        if (!$fila) { $pdo->rollBack(); json_error('La compra no existe', 404); }
        if ($desde && $fila['fecha_hora'] <= $desde) {
            $pdo->rollBack();
            json_error('Esa compra es de una jornada ya cerrada y no se puede borrar', 409);
        }

        $quitar = 0;
        if ($fila['producto_id'] !== null) {
            if ($fila['tipo'] === 'venta') {
                // lote de pan suelto: se guardo con el id del producto 'pan' y las unidades en cantidad
                $quitar = (int)$fila['cantidad'];
            } elseif ((int)$fila['especial'] === 1) {
                // compra especial (pastel...): sumo `cantidad` unidades a su propio insumo
                $quitar = (int)$fila['cantidad'];
            } elseif ($fila['rendimiento_compra'] !== null) {
                $quitar = (int)$fila['rendimiento_compra'];
            }
        }
        if ($quitar > 0) {
            $sumarStock->execute([-$quitar, $fila['producto_id']]);
        }

        $pdo->prepare("DELETE FROM compras WHERE id = ?")->execute([$id]);
    }

    $pdo->commit();
    json_response(['ok' => true, 'tipo' => $tipo, 'id' => $id]);

} catch (Throwable $e) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    json_error('Error al borrar el movimiento', 500, $e->getMessage());
}
