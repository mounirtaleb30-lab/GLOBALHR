# Guide de l'auditeur

> Public : rôle **Auditeur** (privilégié, en **lecture seule**). Son attribution passe en général par une double validation.
> Retour au [sommaire](README.md).

---

## 1. Ce que vous pouvez consulter

| Domaine | Accès |
|---|---|
| Collaborateurs | Dossiers, y compris les données confidentielles (C2/C3), dans le périmètre attribué |
| Utilisateurs, rôles, attributions, politique de sécurité | Lecture |
| Workflows | Définitions et instances (qui a décidé quoi, quand) |
| Journal d'audit | Lecture et **vérification d'intégrité** |
| Organisation, sociétés | Lecture |
| Congés, temps, entretiens, talents, recrutement, formation | Lecture |
| Paie | Règles de paie (lecture) |
| Tableau de bord RH, rapports partagés | Lecture |

Vous ne pouvez **rien modifier** : aucun bouton de création, de validation ou de suppression n'apparaît.

## 2. Démarche d'audit conseillée

1. **Journal d'audit** : filtrer par période et par action (attributions de rôles, consultations de données confidentielles, téléchargements C3, imports, clôtures de paie). Lancer **« Vérifier l'intégrité »** : toute modification d'une ligne serait détectée.
2. **Rôles et attributions** : vérifier les rôles privilégiés, leurs périmètres et leurs dates ; les attributions en attente de validation n'accordent aucun droit.
3. **Workflows** : contrôler les circuits publiés et les décisions (personne ne valide sa propre demande ; décisions par délégation tracées comme telles).
4. **Politique de sécurité** : double authentification exigée pour les rôles privilégiés, verrouillage, durée des sessions.
5. **Séparation des tâches en paie** : clôtures, validations de comptes bancaires et corrections faites par une autre personne que l'auteur (visibles dans le journal).

Chacune de vos consultations de données confidentielles est elle-même journalisée.
