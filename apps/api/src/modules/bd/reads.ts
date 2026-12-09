/**
 * What Business Development lets other modules read [BD; DECISIONS §35] — the platform's rule since Governance's walk: a
 * module reads another only through the read functions it exports here, never its models. Governance's late-work alert
 * reads BD's late development projects (port P4).
 */
export { lateProjects as lateBdProjects } from './projects.service';
