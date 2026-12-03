-- Instalar en Supabase después de entradas.sql.
-- Restablece los QR de prueba ya registrados, conservando su número y código.
BEGIN;

CREATE OR REPLACE FUNCTION public.reset_entradas_prueba()
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_codigos TEXT[];
    v_codigo_completa TEXT;
    v_mesa_actual TEXT;
    v_mesa TEXT;
    v_count INTEGER;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('parrandon-pruebas-qr-901-903'));

    -- La huella identifica los QR entregados aunque se cambien los datos o las notas.
    SELECT array_agg(e.code),
           max(e.code) FILTER (WHERE e.number = 903),
           max(e.table_id) FILTER (WHERE e.number = 903)
    INTO v_codigos, v_codigo_completa, v_mesa_actual
    FROM public.entradas e
    JOIN (VALUES
        (901, 'f69d3a99b4d72de6c2b3885eab2026a94a01fd5209f0288875c36e0dc6c322f3'),
        (902, 'e144928a4ff52b52ea257dce48a18692a6103b3d4808384d9cbd6d8cc8acfd5f'),
        (903, 'eb28896ebd2bc7f5e43de930efd6857d0818c9dcc904e5474d5a5005c7fe5cfd')
    ) AS prueba(number, huella)
      ON e.number = prueba.number AND encode(sha256(convert_to(e.code, 'UTF8')), 'hex') = prueba.huella;

    IF v_codigos IS NULL THEN
        RETURN 0;
    END IF;

    -- Bloquea primero la mesa, como claim_table y asignar_mesa_derivacion.
    IF v_codigo_completa IS NOT NULL THEN
        SELECT m.id INTO v_mesa
        FROM public.mesas m
        WHERE NOT m.blocked AND m.capacity > (
            SELECT count(*) FROM public.entradas e
            WHERE e.table_id = m.id AND e.status IN ('por_verificar', 'activa', 'pago_aplazado')
              AND NOT (e.code = ANY(v_codigos))
        )
        ORDER BY (m.id = v_mesa_actual) DESC NULLS LAST, m.id DESC
        LIMIT 1
        FOR UPDATE OF m;

        IF v_mesa IS NULL THEN
            RAISE EXCEPTION 'No hay una mesa con cupo para la entrada de prueba 903.';
        END IF;
    END IF;

    PERFORM 1 FROM public.entradas WHERE code = ANY(v_codigos) ORDER BY code FOR UPDATE;
    IF EXISTS (SELECT 1 FROM public.entradas WHERE code = ANY(v_codigos) AND sale_id IS NOT NULL) THEN
        RAISE EXCEPTION 'Una entrada de prueba está vinculada a una venta de vendedor. Revisa esa venta antes de restablecerla.';
    END IF;

    UPDATE public.entradas AS e
    SET status = CASE WHEN e.number = 902 THEN 'sin_vender' ELSE 'activa' END,
        holder_type = 'sin_asignar',
        holder_id = NULL,
        holder_name = NULL,
        attendee_name = CASE e.number WHEN 901 THEN 'Prueba Sin Mesa' WHEN 903 THEN 'Prueba Completa' END,
        attendee_first_name = CASE WHEN e.number <> 902 THEN 'Prueba' END,
        attendee_last_name = CASE e.number WHEN 901 THEN 'Sin Mesa' WHEN 903 THEN 'Completa' END,
        attendee_cedula = NULL,
        attendee_phone = NULL,
        table_id = NULL,
        payment_method = CASE WHEN e.number <> 902 THEN 'efectivo_usd' END,
        payment_reference = NULL,
        payment_proof_url = NULL,
        amount = CASE WHEN e.number <> 902 THEN 0 END,
        cash_amount = NULL,
        cash_received_at = NULL,
        currency = CASE WHEN e.number <> 902 THEN 'USD' END,
        rate_applied = NULL,
        reported_by = NULL,
        reported_at = NULL,
        verified_at = CASE WHEN e.number <> 902 THEN now() END,
        verified_by = CASE WHEN e.number <> 902 THEN 'Prueba operativa' END,
        rejection_reason = NULL,
        door_activated = false,
        checked_in_at = NULL,
        checked_in_by = NULL,
        meal_served_at = NULL,
        notes = '[PRUEBA DE EQUIPO] ' || CASE e.number
            WHEN 901 THEN 'Pagada sin mesa'
            WHEN 902 THEN 'Sin pagar'
            WHEN 903 THEN 'Pagada con mesa'
        END,
        updated_at = now()
    WHERE e.code = ANY(v_codigos);
    GET DIAGNOSTICS v_count = ROW_COUNT;

    -- Permite aplicar este reinicio también en instalaciones anteriores al pago aplazado.
    IF (
        SELECT count(*) FROM pg_catalog.pg_attribute
        WHERE attrelid = 'public.entradas'::regclass
          AND attname IN ('pago_aplazado_motivo', 'pago_aplazado_at') AND NOT attisdropped
    ) = 2 THEN
        UPDATE public.entradas
        SET pago_aplazado_motivo = NULL, pago_aplazado_at = NULL
        WHERE code = ANY(v_codigos)
          AND (pago_aplazado_motivo IS NOT NULL OR pago_aplazado_at IS NOT NULL);
    END IF;

    IF v_codigo_completa IS NOT NULL AND public.claim_table(v_codigo_completa, v_mesa, false) <> 'ok' THEN
        RAISE EXCEPTION 'No se pudo reservar un puesto para la entrada de prueba 903. Intenta de nuevo.';
    END IF;

    IF to_regclass('public.derivaciones_puerta') IS NOT NULL THEN
        DELETE FROM public.derivaciones_puerta WHERE entrada_code = ANY(v_codigos);
    END IF;

    RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.reset_entradas_prueba() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reset_entradas_prueba() TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
