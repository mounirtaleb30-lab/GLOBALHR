/**
 * API publique du module IAM pour les autres modules métier (règle « modules-public-api-only ») :
 * le module Nest et le service des comptes (création d'un compte à l'embauche, ADR-072).
 */
export { IamModule } from './iam.module.js';
export { UsersService } from './users/users.service.js';
