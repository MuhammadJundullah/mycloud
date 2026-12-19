import {makeHandler} from '../../server/api.mjs'
export const config={
  path:['/api/session','/api/logout','/api/gallery','/api/status','/api/uploads','/api/uploads/*','/api/media/*']
}
export default makeHandler(process.env)
