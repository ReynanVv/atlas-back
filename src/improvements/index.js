import { ensureAtlasImprovementsSchema } from './schema.js'
import { registerProfileRoutes } from './profile-routes.js'
import { registerReviewRoutes } from './review-routes.js'
import { registerLinkRequestRoutes } from './link-request-routes.js'
import { registerSessionRoutes } from './session-routes.js'
import { registerTemplateRoutes } from './template-routes.js'
import { registerWorkoutCopyRoutes } from './workout-copy-routes.js'
import { registerWorkoutRoutes } from './workout-routes.js'

import { registerAnalyticsRoutes } from './analytics-routes.js'

import { registerProgressRecordsRoutes } from './progress-records-routes.js'

export { ensureAtlasImprovementsSchema }

export function registerAtlasImprovementRoutes(deps) {
  registerProfileRoutes(deps)
  registerReviewRoutes(deps)
  registerLinkRequestRoutes(deps)
  registerTemplateRoutes(deps)
  registerWorkoutRoutes(deps)
  registerWorkoutCopyRoutes(deps)
  registerSessionRoutes(deps)
  registerAnalyticsRoutes(deps)
  registerProgressRecordsRoutes(deps)
}
