import {makeHandler} from '../../server/api.mjs'
export const config={
  path:['/api/login-history','/api/backup','/api/backup/*','/api/session','/api/logout','/api/gallery','/api/status','/api/uploads','/api/uploads/*','/api/media/*']
}
export default makeHandler(process.env)
