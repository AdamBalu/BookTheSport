import { ProductsCronModule } from '../products/cron/products-cron.module'
import { ProductsWorkTask } from '../products/cron/products-work.task'
import { runTask } from './utils/run-task'

void runTask(ProductsCronModule, ProductsWorkTask)
