import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const media = JSON.parse(readFileSync(new URL('./exercise-media.json', import.meta.url), 'utf8'))

// Original Atlas text. Media is deliberately nullable until individually verified.
// Keep slugs stable: they determine the persistent global exercise UUID.
const entries = [
  ['supino-reto-barra', 'Supino reto com barra', 'Peitoral', 'Barra e banco', 'Peitoral maior', 'Tríceps|Deltoide anterior', 'Deite-se com os pés apoiados e desça a barra de modo controlado em direção ao peito. Estenda os braços sem perder a estabilidade das escápulas.'],
  ['supino-inclinado-halteres', 'Supino inclinado com halteres', 'Peitoral', 'Halteres e banco inclinado', 'Peitoral maior', 'Tríceps|Deltoide anterior', 'Apoie as costas no banco inclinado. Desça os halteres ao lado do peito e empurre para cima de forma controlada.'],
  ['crucifixo-halteres', 'Crucifixo reto com halteres', 'Peitoral', 'Halteres e banco', 'Peitoral maior', 'Deltoide anterior', 'Com os cotovelos levemente flexionados, abra os braços até uma amplitude confortável e aproxime os halteres sobre o peito.'],
  ['flexao-bracos', 'Flexão de braços', 'Peitoral', 'Peso corporal', 'Peitoral maior', 'Tríceps|Deltoide anterior|Abdômen', 'Apoie mãos e pés, mantendo o tronco alinhado. Flexione os cotovelos para aproximar o peito do chão e retorne.'],
  ['puxada-frontal', 'Puxada frontal na polia', 'Costas', 'Polia alta', 'Grande dorsal', 'Bíceps|Trapézio', 'Sente-se com as coxas apoiadas. Puxe a barra em direção à parte superior do peito sem balançar o tronco e retorne lentamente.'],
  ['remada-curvada-barra', 'Remada curvada com barra', 'Costas', 'Barra', 'Grande dorsal|Romboides', 'Bíceps|Trapézio', 'Incline o tronco a partir do quadril, mantendo a coluna estável. Puxe a barra em direção ao abdômen e controle a descida.'],
  ['remada-baixa', 'Remada baixa na polia', 'Costas', 'Polia baixa', 'Grande dorsal|Romboides', 'Bíceps|Trapézio', 'Sente-se com os pés apoiados e puxe o cabo em direção ao abdômen, mantendo o tronco estável.'],
  ['remada-unilateral', 'Remada unilateral com halter', 'Costas', 'Halter e banco', 'Grande dorsal', 'Bíceps|Romboides', 'Apoie uma mão no banco e puxe o halter na direção do quadril, evitando girar o tronco.'],
  ['barra-fixa', 'Barra fixa', 'Costas', 'Barra fixa', 'Grande dorsal', 'Bíceps|Trapézio', 'Segure a barra e eleve o corpo com controle até aproximar o queixo da barra. Desça sem balançar.'],
  ['agachamento-livre', 'Agachamento livre com barra', 'Quadríceps', 'Barra', 'Quadríceps|Glúteo máximo', 'Adutores|Abdômen', 'Flexione quadris e joelhos mantendo os pés firmes e a coluna estável. Retorne à posição em pé.'],
  ['leg-press', 'Leg press 45°', 'Quadríceps', 'Leg press', 'Quadríceps|Glúteo máximo', 'Adutores', 'Apoie os pés na plataforma. Flexione os joelhos até uma amplitude confortável sem descolar a pelve do encosto e empurre a plataforma.'],
  ['cadeira-extensora', 'Cadeira extensora', 'Quadríceps', 'Máquina extensora', 'Quadríceps', '', 'Ajuste a máquina para alinhar o eixo ao joelho. Estenda as pernas sem impulso e retorne lentamente.'],
  ['afundo', 'Afundo com halteres', 'Quadríceps', 'Halteres', 'Quadríceps|Glúteo máximo', 'Adutores', 'Dê um passo à frente, flexione os dois joelhos com controle e retorne mantendo o equilíbrio.'],
  ['mesa-flexora', 'Mesa flexora', 'Posteriores de coxa', 'Máquina flexora', 'Isquiotibiais', 'Gastrocnêmio', 'Deite-se e ajuste o apoio próximo aos tornozelos. Flexione os joelhos sem elevar o quadril e controle a volta.'],
  ['stiff-halteres', 'Stiff com halteres', 'Posteriores de coxa', 'Halteres', 'Isquiotibiais|Glúteo máximo', 'Eretores da espinha', 'Com os joelhos levemente flexionados, leve o quadril para trás enquanto os halteres descem próximos às pernas. Retorne estendendo o quadril.'],
  ['elevacao-pelvica', 'Elevação pélvica com barra', 'Glúteos', 'Barra e banco', 'Glúteo máximo', 'Isquiotibiais', 'Apoie a parte superior das costas no banco, posicione a barra protegida sobre o quadril e eleve a pelve sem hiperestender a lombar.'],
  ['cadeira-abdutora', 'Cadeira abdutora', 'Glúteos', 'Máquina abdutora', 'Glúteo médio|Glúteo mínimo', 'Tensor da fáscia lata', 'Sente-se com o tronco estável e afaste as pernas contra a resistência. Retorne de forma controlada.'],
  ['panturrilha-em-pe', 'Elevação de panturrilha em pé', 'Panturrilhas', 'Peso corporal', 'Gastrocnêmio|Sóleo', '', 'Eleve os calcanhares mantendo o equilíbrio e desça de forma controlada. Use um apoio quando necessário.'],
  ['desenvolvimento-halteres', 'Desenvolvimento com halteres', 'Ombros', 'Halteres', 'Deltoide anterior|Deltoide lateral', 'Tríceps', 'Com os halteres próximos aos ombros, estenda os braços acima da cabeça sem arquear excessivamente a lombar.'],
  ['elevacao-lateral', 'Elevação lateral com halteres', 'Ombros', 'Halteres', 'Deltoide lateral', 'Supraespinal', 'Eleve os braços lateralmente até uma amplitude confortável com os cotovelos levemente flexionados. Desça sem impulso.'],
  ['crucifixo-inverso', 'Crucifixo inverso com halteres', 'Ombros', 'Halteres', 'Deltoide posterior', 'Romboides|Trapézio', 'Incline o tronco com estabilidade e abra os braços para os lados. Retorne controlando os halteres.'],
  ['rosca-direta', 'Rosca direta com barra', 'Bíceps', 'Barra', 'Bíceps braquial', 'Braquial|Braquiorradial', 'Mantenha os cotovelos próximos ao tronco e flexione os braços para elevar a barra. Desça sem balançar o corpo.'],
  ['rosca-martelo', 'Rosca martelo com halteres', 'Bíceps', 'Halteres', 'Braquial|Braquiorradial', 'Bíceps braquial', 'Segure os halteres com as palmas voltadas uma para a outra. Flexione os cotovelos e retorne com controle.'],
  ['triceps-corda', 'Tríceps na polia com corda', 'Tríceps', 'Polia alta e corda', 'Tríceps braquial', '', 'Mantenha os cotovelos ao lado do tronco. Estenda os braços puxando a corda para baixo e retorne controladamente.'],
  ['triceps-testa', 'Tríceps testa com halteres', 'Tríceps', 'Halteres e banco', 'Tríceps braquial', '', 'Deite-se no banco e flexione os cotovelos para aproximar os halteres dos lados da cabeça. Estenda os cotovelos sem movimentar excessivamente os braços.'],
  ['prancha', 'Prancha abdominal', 'Abdômen', 'Peso corporal', 'Reto abdominal|Transverso do abdômen', 'Oblíquos|Glúteos', 'Apoie antebraços e pés e mantenha o corpo alinhado, respirando normalmente durante a sustentação.'],
  ['abdominal-crunch', 'Abdominal curto', 'Abdômen', 'Peso corporal', 'Reto abdominal', 'Oblíquos', 'Deite-se com joelhos flexionados e eleve levemente as escápulas do chão sem puxar o pescoço. Retorne lentamente.'],
  ['dead-bug', 'Dead bug', 'Abdômen', 'Peso corporal', 'Transverso do abdômen|Reto abdominal', 'Oblíquos', 'Deite-se de costas, eleve braços e pernas e estenda alternadamente um braço e a perna oposta mantendo o tronco estável.'],
  ['caminhada-esteira', 'Caminhada na esteira', 'Cardio', 'Esteira', 'Quadríceps|Glúteos|Panturrilhas', '', 'Caminhe em velocidade confortável com postura estável. Ajuste velocidade e inclinação de acordo com a prescrição.'],
  ['bicicleta-ergometrica', 'Bicicleta ergométrica', 'Cardio', 'Bicicleta ergométrica', 'Quadríceps|Glúteos', 'Isquiotibiais|Panturrilhas', 'Ajuste a altura do selim e pedale com ritmo constante, mantendo postura confortável.'],
  ['alongamento-peitoral', 'Alongamento de peitoral na parede', 'Mobilidade', 'Parede', 'Peitoral maior', '', 'Apoie o antebraço na parede e gire o tronco suavemente até sentir alongamento confortável no peito.'],
  ['mobilidade-toracica', 'Rotação torácica deitada', 'Mobilidade', 'Peso corporal', 'Região torácica', '', 'Deite-se de lado com os joelhos flexionados e abra o braço superior girando suavemente o tórax, sem forçar a amplitude.'],
]

export function catalogId(slug) {
  const hash = createHash('sha256').update('atlas-exercise:' + slug).digest('hex')
  return hash.slice(0, 8) + '-' + hash.slice(8, 12) + '-5' + hash.slice(13, 16) + '-8' + hash.slice(17, 20) + '-' + hash.slice(20, 32)
}

export const exerciseCatalog = entries.map(([slug, name, category, equipment, primary, secondary, description]) => ({
  id: catalogId(slug), slug, name, category, equipment, description,
  ...media[slug],
  primaryMuscles: primary.split('|').filter(Boolean),
  secondaryMuscles: secondary.split('|').filter(Boolean),
}))

export async function ensureExerciseCatalog(pool) {
  await pool.query(`
    ALTER TABLE atlas_exercises
      ADD COLUMN IF NOT EXISTS catalog_slug TEXT,
      ADD COLUMN IF NOT EXISTS equipment TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS primary_muscles TEXT[] NOT NULL DEFAULT '{}',
      ADD COLUMN IF NOT EXISTS secondary_muscles TEXT[] NOT NULL DEFAULT '{}',
      ADD COLUMN IF NOT EXISTS image_url TEXT,
      ADD COLUMN IF NOT EXISTS image_end_url TEXT,
      ADD COLUMN IF NOT EXISTS image_variants JSONB NOT NULL DEFAULT '{}'::jsonb;
  `)
  for (const ex of exerciseCatalog) {
    await pool.query(
      `INSERT INTO atlas_exercises
        (id, owner_id, catalog_slug, name, category, equipment, muscle_groups,
         primary_muscles, secondary_muscles, description, image_url, image_end_url, video_url, image_variants)
       VALUES ($1, NULL, $2, $3, $4, $5, $6::text[], $7::text[], $8::text[], $9, $10, $11, $12, $13::jsonb)
       ON CONFLICT (id) DO UPDATE SET
         image_url = COALESCE(atlas_exercises.image_url, EXCLUDED.image_url),
         image_end_url = COALESCE(atlas_exercises.image_end_url, EXCLUDED.image_end_url),
         video_url = COALESCE(atlas_exercises.video_url, EXCLUDED.video_url),
         image_variants = EXCLUDED.image_variants || atlas_exercises.image_variants
       WHERE atlas_exercises.owner_id IS NULL AND atlas_exercises.catalog_slug = EXCLUDED.catalog_slug`,
      [ex.id, ex.slug, ex.name, ex.category, ex.equipment,
        [...new Set([...ex.primaryMuscles, ...ex.secondaryMuscles])],
        ex.primaryMuscles, ex.secondaryMuscles, ex.description, ex.imageUrl, ex.imageEndUrl, ex.videoUrl, JSON.stringify(ex.imageVariants || {})]
    )
  }
}
