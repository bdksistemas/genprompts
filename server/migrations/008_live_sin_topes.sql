-- Decisión del operador (2026-12-21): en modo real APIMart cobra lo que cobre y el sistema no bloquea por costo.
-- Los topes del modo real quedan apagados (strict = 0); las filas se conservan por si se quieren reactivar.
-- El modo simulado conserva sus topes.
UPDATE budgets SET strict = 0 WHERE mode = 'live';
