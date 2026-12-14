import { sync } from '../../../../../sync/endpoint.ts'
import { write } from '../../../../../sync/operations.ts'

export default sync(write)
