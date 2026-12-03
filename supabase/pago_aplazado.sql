-- Aplicar después de entradas.sql. Conserva las entradas, mesas y turnos existentes.
BEGIN;

ALTER TABLE public.entradas
    ADD COLUMN IF NOT EXISTS pago_aplazado_motivo TEXT,
    ADD COLUMN IF NOT EXISTS pago_aplazado_at TIMESTAMPTZ;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint
        WHERE conrelid = 'public.entradas'::regclass AND conname = 'entradas_pago_aplazado_datos_check'
    ) THEN
        ALTER TABLE public.entradas
        ADD CONSTRAINT entradas_pago_aplazado_datos_check CHECK (
            status <> 'pago_aplazado' OR (
                COALESCE(pago_aplazado_motivo ~ '[^[:space:]]', FALSE)
                AND char_length(pago_aplazado_motivo) <= 500
                AND pago_aplazado_at IS NOT NULL
            )
        );
    END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.derivaciones_puerta (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entrada_code TEXT NOT NULL REFERENCES public.entradas(code) ON DELETE CASCADE,
    destino TEXT NOT NULL CHECK (destino IN ('ubicacion', 'taquilla')),
    enviado_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    cerrado_at TIMESTAMPTZ,
    mesa_asignada TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_derivacion_pendiente_por_entrada
    ON public.derivaciones_puerta (entrada_code, destino)
    WHERE cerrado_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_derivacion_pendiente_por_destino
    ON public.derivaciones_puerta (destino, enviado_at)
    WHERE cerrado_at IS NULL;

ALTER TABLE public.derivaciones_puerta ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.derivaciones_puerta FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.derivaciones_puerta TO service_role;

-- Los pagos aplazados ocupan un puesto y pueden reservar mesa.
CREATE OR REPLACE FUNCTION public.claim_table(p_code TEXT, p_table TEXT, p_force BOOLEAN DEFAULT FALSE)
RETURNS TEXT
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_capacity INT;
    v_blocked BOOLEAN;
    v_status TEXT;
    v_current TEXT;
    v_taken INT;
BEGIN
    SELECT capacity, blocked INTO v_capacity, v_blocked
    FROM public.mesas WHERE id = p_table FOR UPDATE;
    IF NOT FOUND THEN
        RETURN 'mesa_no_existe';
    END IF;

    SELECT status, table_id INTO v_status, v_current
    FROM public.entradas WHERE code = p_code FOR UPDATE;
    IF NOT FOUND THEN
        RETURN 'entrada_no_existe';
    END IF;

    IF v_status NOT IN ('por_verificar', 'activa', 'pago_aplazado') THEN
        RETURN 'entrada_no_activa';
    END IF;

    IF v_current = p_table THEN
        RETURN 'ok';
    END IF;

    IF NOT p_force THEN
        IF v_blocked THEN
            RETURN 'mesa_bloqueada';
        END IF;

        SELECT COUNT(*) INTO v_taken
        FROM public.entradas
        WHERE table_id = p_table
          AND status IN ('por_verificar', 'activa', 'pago_aplazado')
          AND code <> p_code;

        IF v_taken >= v_capacity THEN
            RETURN 'mesa_llena';
        END IF;
    END IF;

    UPDATE public.entradas
    SET table_id = p_table, updated_at = NOW()
    WHERE code = p_code;

    RETURN 'ok';
END;
$$;

REVOKE ALL ON FUNCTION public.claim_table(TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_table(TEXT, TEXT, BOOLEAN) TO service_role;

-- Los pagos aplazados sin mesa van únicamente a Ubicación.
CREATE OR REPLACE FUNCTION public.encolar_derivacion_puerta(p_code TEXT, p_destino TEXT)
RETURNS UUID
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_entrada public.entradas%ROWTYPE;
    v_id UUID;
BEGIN
    SELECT * INTO v_entrada FROM public.entradas WHERE code = p_code FOR UPDATE;
    IF NOT FOUND OR v_entrada.checked_in_at IS NOT NULL OR p_destino IS NULL THEN
        RETURN NULL;
    END IF;
    IF p_destino = 'ubicacion' THEN
        IF v_entrada.status NOT IN ('activa', 'por_verificar', 'pago_aplazado') OR v_entrada.table_id IS NOT NULL THEN
            RETURN NULL;
        END IF;
    ELSIF p_destino = 'taquilla' THEN
        IF v_entrada.status <> 'sin_vender' THEN
            RETURN NULL;
        END IF;
    ELSE
        RETURN NULL;
    END IF;

    UPDATE public.derivaciones_puerta SET cerrado_at = NOW()
    WHERE entrada_code = p_code AND destino <> p_destino AND cerrado_at IS NULL;

    SELECT id INTO v_id FROM public.derivaciones_puerta
    WHERE entrada_code = p_code AND destino = p_destino AND cerrado_at IS NULL;
    IF FOUND THEN
        RETURN v_id;
    END IF;

    INSERT INTO public.derivaciones_puerta (entrada_code, destino)
    VALUES (p_code, p_destino) RETURNING id INTO v_id;
    RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.encolar_derivacion_puerta(TEXT,TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.encolar_derivacion_puerta(TEXT,TEXT) TO service_role;

-- El orden de bloqueo es mesa, entrada y turno.
CREATE OR REPLACE FUNCTION public.asignar_mesa_derivacion(p_turno UUID, p_mesa TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_code TEXT;
    v_entrada public.entradas%ROWTYPE;
    v_turno public.derivaciones_puerta%ROWTYPE;
    v_resultado TEXT;
BEGIN
    SELECT entrada_code INTO v_code FROM public.derivaciones_puerta
    WHERE id = p_turno AND destino = 'ubicacion';
    IF NOT FOUND THEN
        RETURN 'turno_no_existe';
    END IF;

    PERFORM 1 FROM public.mesas WHERE id = p_mesa FOR UPDATE;
    IF NOT FOUND THEN
        RETURN 'mesa_no_existe';
    END IF;

    SELECT * INTO v_entrada FROM public.entradas WHERE code = v_code FOR UPDATE;
    IF NOT FOUND THEN
        RETURN 'turno_no_existe';
    END IF;

    SELECT * INTO v_turno FROM public.derivaciones_puerta
    WHERE id = p_turno FOR UPDATE;
    IF NOT FOUND THEN
        RETURN 'turno_no_existe';
    END IF;
    IF v_entrada.status NOT IN ('activa', 'por_verificar', 'pago_aplazado') THEN
        RETURN 'turno_resuelto';
    END IF;
    IF v_turno.cerrado_at IS NOT NULL THEN
        IF v_turno.mesa_asignada = p_mesa AND v_entrada.table_id = p_mesa THEN
            RETURN 'ok';
        END IF;
        RETURN 'turno_resuelto';
    END IF;
    IF v_entrada.checked_in_at IS NOT NULL THEN
        RETURN 'turno_resuelto';
    END IF;
    IF v_entrada.table_id IS NOT NULL AND v_entrada.table_id <> p_mesa THEN
        RETURN 'entrada_con_mesa';
    END IF;

    v_resultado := public.claim_table(v_code, p_mesa, FALSE);
    IF v_resultado = 'ok' THEN
        UPDATE public.derivaciones_puerta
        SET cerrado_at = NOW(), mesa_asignada = p_mesa
        WHERE id = p_turno;
    END IF;
    RETURN v_resultado;
END;
$$;

REVOKE ALL ON FUNCTION public.asignar_mesa_derivacion(UUID,TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.asignar_mesa_derivacion(UUID,TEXT) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
