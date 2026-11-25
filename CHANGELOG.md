# Journal des versions

Chaque version publiée (étiquette `vX.Y.Z`) produit les images `ghr-api`, `ghr-worker`, `ghr-web`, `ghr-migrate` et `ghr-installer`, leur inventaire de composants (SBOM), un rapport de vulnérabilités et les scripts `install.sh` / `install.ps1` (workflow Release, ADR-080, ADR-081).

## Non publié

### Ajouts

- Assistant d'installation et d'exploitation web (`apps/installer`, ADR-081) pour trois cibles : serveur Linux, poste Windows et poste de développeur. Il est disponible en français, en anglais et en arabe.
- Opérations couvertes : installation, mise à jour avec retour arrière automatique, sauvegarde et restauration, paramètres, comptes SuperAdmin, diagnostic, kit de récupération et désinstallation.
- Sauvegardes : modes ponctuels `--once`, `--list` et `--restore` dans `backup-loop.sh`.
- PostgreSQL du poste de développeur dans Docker : `pnpm dev:deps --db` (port 5433).

### Corrections

- Pile de référence : les sauvegardes attendent la fin des migrations, pour éviter une première sauvegarde vide et une fausse alerte de restauration.
