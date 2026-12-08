<?php
/**
 * GET /api/balance.php
 * Balance del dia en curso. Toda la logica vive en balance_lib.php.
 */
require_once __DIR__ . '/balance_lib.php';

$b = calcular_balance(get_db());
unset($b['deuda_resultante']);
json_response($b);
