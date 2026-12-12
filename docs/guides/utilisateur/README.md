# Mode opératoire de GLOBAL HR PLATFORM

> Public : toutes les personnes qui utilisent la plateforme, de l'éditeur (SuperAdmin) au collaborateur.
> Chaque guide décrit **ce que voit et fait un profil**, écran par écran, avec les libellés exacts de l'interface.
> Les captures et noms de menus sont ceux de l'interface en français ; l'interface existe aussi en anglais et en arabe (de droite à gauche).

---

## 1. Quel guide lire ?

| Je suis… | Rôle dans l'application | Guide |
|---|---|---|
| Tout utilisateur (à lire en premier) | — | [Premiers pas](01-premiers-pas.md) |
| L'éditeur de la plateforme | **SuperAdmin** (console `/platform`) | [SuperAdmin](02-superadmin.md) |
| L'administrateur de mon organisation | **Administrateur client** | [Administrateur client](03-administrateur-client.md) |
| Directeur ou gestionnaire RH | **Direction RH**, **Gestionnaire RH** | [Ressources humaines](04-ressources-humaines.md) |
| Responsable ou gestionnaire de la paie | **Responsable paie**, **Gestionnaire paie** | [Paie](05-paie.md) |
| Responsable de la formation | **Responsable formation** | [Formation et compétences](06-formation.md) |
| Chargé de recrutement, ou intervenant en entretien | **Recruteur** | [Recrutement](07-recrutement.md) |
| Manager d'une équipe | **Manager** | [Manager](08-manager.md) |
| Collaborateur | **Collaborateur** | [Collaborateur](09-collaborateur.md) |
| Auditeur interne ou externe | **Auditeur** | [Auditeur](10-auditeur.md) |
| Candidat, ou destinataire d'une attestation | aucun compte | [Pages publiques](11-pages-publiques.md) |
| Exploitant technique (installation, sauvegardes) | accès au serveur | [Exploitation](12-exploitation.md) |

Une même personne peut cumuler plusieurs rôles (par exemple Manager **et** Gestionnaire RH) : elle voit alors l'union des menus et des onglets correspondants. Les guides se complètent.

## 2. Les interfaces

| Interface | Adresse | Qui | Connexion |
|---|---|---|---|
| **Console éditeur** | `/platform` | SuperAdmin, Support | `/platform/login`, double authentification **obligatoire** |
| **Espace client** | `/app` | tous les utilisateurs d'une organisation | `/login` + **identifiant de l'espace** (ex. `groupe-atlas`) |
| **Activation / nouveau mot de passe** | `/activation`, `/reset-password` | invités, comptes réinitialisés | lien reçu (e-mail ou remis par l'administrateur) |
| **Page carrière** | `/careers/<espace>` | candidats (public) | aucune |
| **Vérification d'attestation** | `/verify/<espace>` | tout destinataire d'un document (public) | aucune |
| **Assistant d'installation** | `https://<serveur>:8443` (temporaire) | exploitant | code à usage unique affiché dans le terminal |

Exemples d'adresses (édition de test) : `https://ghr-test.<sous-domaine>.workers.dev/fr/login`, `https://ghr-test.<sous-domaine>.workers.dev/fr/platform/login`.

## 3. Ce que voit chaque rôle (menu de l'espace client)

Le menu n'affiche **que** les pages autorisées par les droits de la personne ; un module non souscrit (licence) n'apparaît pour personne. « Accueil », « Mes tâches » et « Mon compte » sont toujours présents.

| Menu | Adm. client | Dir. RH | Gest. RH | Resp. paie | Gest. paie | Resp. form. | Recruteur | Manager | Collab. | Auditeur |
|---|---|---|---|---|---|---|---|---|---|---|
| Tableau de bord RH | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | | ✓ |
| Rapports | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ (consulter) | | ✓ (consulter) |
| Collaborateurs | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | | ✓ (son équipe) | ✓ (sa fiche) | ✓ |
| Imports | ✓ | ✓ | ✓ | | | ✓ (formation) | | | | |
| Attestations | ✓ | ✓ | ✓ | ✓¹ | ✓¹ | ✓¹ | ✓¹ | ✓¹ | ✓ | ✓¹ |
| Congés | ✓ | ✓ | ✓ | ✓ (lecture) | ✓ (lecture) | | | ✓ (équipe) | ✓ | ✓ (lecture) |
| Paie | ✓ | ✓ (règles, lecture) | | ✓ | ✓ | | | | | ✓ (règles, lecture) |
| Mes bulletins | ✓ | | | ✓ | ✓ | | | | ✓ | |
| Formation | ✓ | ✓ | ✓ | | | ✓ | | ✓ | ✓ | ✓ |
| Évaluation | ✓ | ✓ | ✓ | ✓¹ | ✓¹ | ✓¹ | ✓¹ | ✓ | ✓ | ✓ |
| Recrutement | ✓ | ✓ | ✓ | | | | ✓ | ✓ (demandes) | | ✓ (lecture) |
| Temps et présences | ✓ | ✓ | ✓ | ✓¹ | ✓¹ | ✓¹ | ✓¹ | ✓ | ✓ | ✓ (lecture) |
| Carrière et talents | ✓ | ✓ | ✓ | ✓¹ | ✓¹ | ✓¹ | ✓¹ | ✓ | ✓ | ✓ (lecture) |
| Organisation, Sociétés | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | | ✓ |
| Utilisateurs, Rôles et permissions | ✓ | ✓ (lecture) | ✓ (lecture) | | | | | | | ✓ (lecture) |
| Sécurité | ✓ | | | | | | | | | ✓ (lecture) |
| Workflows | ✓ | ✓ (lecture) | | | | | | | | ✓ (lecture) |
| Journal d'audit | ✓ | ✓ | | | | | | | | ✓ |
| Paramétrage (champs, formulaires, menu) | ✓ | | | | | | | | | |
| Identité visuelle, Notifications | ✓ | | | | | | | | | |

¹ Espace personnel seulement (« Mes documents », « Mes évaluations », « Ma présence », « Moi ») : ces menus sont ouverts à tout utilisateur dont le compte est rattaché à un dossier collaborateur, dès que le module est souscrit. Les onglets de gestion n'apparaissent qu'avec les droits correspondants.

Les rôles système peuvent être complétés par des **rôles personnalisés** créés par l'administrateur client (voir [Administrateur client § Rôles](03-administrateur-client.md#4-rôles-et-permissions)).

## 4. Notions communes à tous les guides

- **Périmètre** : un rôle est attribué avec un périmètre (tout l'espace, un pays, une société, un établissement, une unité et ses sous-unités, l'équipe directe, l'équipe complète, soi-même). Chaque liste, chaque indicateur et chaque rapport ne porte **que** sur les dossiers de ce périmètre.
- **Sensibilité des données** : chaque donnée a un niveau — C1 (courante), C2 (personnelle : date de naissance, adresse…), C3 (confidentielle : salaire, coordonnées bancaires, pièce d'identité, certificat médical). Le serveur retire ce que la personne n'a pas le droit de voir. Afficher ou télécharger une donnée C3 demande une **confirmation d'identité** (mot de passe + code) et laisse une trace.
- **Circuits de validation (workflows)** : congés, mouvements, formations, ouvertures de poste, propositions d'embauche, attributions de rôles privilégiés… passent par un circuit conçu par l'administrateur. Personne ne valide **sa propre** demande ; les tâches arrivent dans **Mes tâches** et dans la cloche de notifications.
- **Délégation** : pendant une absence, un valideur confie ses tâches à une autre personne, qui décide « pour le compte de » (tracé comme tel).
- **Séparation des tâches** : les opérations sensibles exigent une **seconde personne** (clôture de paie, validation d'un compte bancaire, publication puis validation des règles de paie, bulletin rectificatif, réouverture de période).
- **Dates d'effet** : l'organisation, les affectations, les éléments de paie et les règles sont **datés** ; on consulte et on modifie « à date », l'historique est conservé.
- **Journal** : chaque action importante est tracée (qui, quoi, quand, depuis où) dans un journal infalsifiable.

## 5. Besoin d'aide ?

| Situation | Que faire |
|---|---|
| Mot de passe oublié, compte bloqué | Demander à l'administrateur de son espace un **lien de réinitialisation** ou un **mot de passe provisoire** (pas de libre-service). |
| Téléphone d'authentification perdu | Utiliser un **code de secours** ; sinon demander à l'administrateur une **réinitialisation de la double authentification**. |
| Une page ou un bouton manque | Les droits ne le permettent pas sur ce périmètre, ou le module n'est pas souscrit : voir l'administrateur de l'espace. |
| Un chiffre semble faux dans un indicateur | Cliquer dessus : le détail liste les dossiers comptés. |
| SuperAdmin sans accès | Voir [SuperAdmin § 8](02-superadmin.md#8-dépannage-des-comptes-superadmin-ligne-de-commande). |
