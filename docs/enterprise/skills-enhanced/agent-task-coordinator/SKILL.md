---
name: agent-task-coordinator
description: Use when coordinating multiple agents for complex tasks, managing agent teams, or delegating work across specialized agents. Includes patterns for agent communication, task delegation, and team coordination following Qwen Orchestrator conventions. Based on agent collaboration patterns and distributed systems best practices.
license: MIT
---

Adaptation note: This skill is subordinate to Muse's own goals, memory, scheduling and delegation systems. It must not start a competing memory tree, goal system or delegation layer for Muse itself unasked. It applies to agent and bot projects or when the user explicitly invokes it.

# Agent Task Coordinator

## Overview

This skill provides guidance for coordinating multiple AI agents, managing agent teams, and delegating work across specialized agents. It covers communication patterns, task decomposition, and team coordination strategies. Based on agent collaboration patterns and distributed systems best practices.

## When to Use

**Use this skill when:**

- Coordinating multiple agents for complex tasks
- Managing agent teams with different specializations
- Delegating work across specialized agents
- Designing agent communication patterns
- Breaking down complex tasks for parallel execution
- Managing agent team lifecycle
- Implementing agent team composition strategies
- Setting up task decomposition workflows
- Creating agent communication protocols
- Building agent swarm patterns
- Implementing agent handoff mechanisms
- Managing agent task state machines
- Implementing agent team health monitoring
- Creating agent team shutdown procedures
- Building agent team documentation
- Setting up agent team metrics and KPIs
- Implementing agent team error handling
- Creating agent team retry strategies
- Building agent team monitoring dashboards
- Setting up agent team alerting
- Implementing agent team resource management
- Creating agent team scaling strategies

**Do NOT use this skill when:**

- Single-agent tasks (use specific skill for the task)
- Simple, linear workflows (use standard workflow patterns)
- Non-agentic workflows (use standard application development)
- Basic task automation without agent coordination

## Core Patterns

### Agent Team Composition

```
┌─────────────────────────────────────────────────────────────┐
│              Team Lead (Orchestrator)                       │
│  └── Task decomposition, coordination, synthesis            │
├─────────────────────────────────────────────────────────────┤
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐         │
│  │  Implementer│  │   Reviewer  │  │   Debugger  │         │
│  │   (Parallel)│  │   (Parallel)│  │   (Parallel)│         │
│  └─────────────┘  └─────────────┘  └─────────────┘         │
│         │              │              │                      │
│         └──────────────┴──────────────┘                      │
│                    │                                         │
│         ┌──────────▼──────────┐                              │
│         │   Integration Point │                              │
│         └─────────────────────┘                              │
└─────────────────────────────────────────────────────────────┘
```

### Task Decomposition Pattern

```dot
digraph task_decomposition {
    rankdir=TB;

    "Complex Task" [shape=box, style=filled, color=lightblue];
    "Task A" [shape=box, style=filled, color=lightgreen];
    "Task B" [shape=box, style=filled, color=lightgreen];
    "Task C" [shape=box, style=filled, color=lightgreen];
    "Synthesis" [shape=box, style=filled, color=lightyellow];

    "Complex Task" -> "Task A";
    "Complex Task" -> "Task B";
    "Complex Task" -> "Task C";
    "Task A" -> "Synthesis";
    "Task B" -> "Synthesis";
    "Task C" -> "Synthesis";
}
```

### Agent Communication Protocol

```
┌─────────────┐                    ┌─────────────┐
│   Sender    │                    │   Receiver  │
│   Agent     │                    │   Agent     │
└──────┬──────┘                    └──────┬──────┘
       │                                  │
       │  1. Request/Task                 │
       │─────────────────────────────────>│
       │                                  │
       │  2. Acknowledgment               │
       │<─────────────────────────────────│
       │                                  │
       │  3. Progress Updates (optional)  │
       │<─────────────────────────────────│
       │                                  │
       │  4. Final Result                 │
       │<─────────────────────────────────│
       │                                  │
       │  5. Confirmation                 │
       │─────────────────────────────────>│
       │                                  │
```

## Task Delegation

### When to Delegate

- **Parallel Execution**: Tasks with no dependencies
- **Specialization**: Tasks matching agent strengths
- **Complexity**: Tasks requiring specific expertise
- **Scale**: Tasks too large for single agent

### When NOT to Delegate

- Simple, linear workflows
- Tasks requiring tight coupling
- When context switching overhead is high
- Small tasks (< 5 minutes estimated)

### Delegation Template

```
Task: [Task description]
Agent Type: [Specialized agent type]
Context: [Relevant background information]
Constraints: [Any limitations or requirements]
Success Criteria: [How to measure success]
Deadline: [If applicable]
```

## Agent Team Lifecycle

### 1. Formation

- Identify task requirements
- Select appropriate agent types
- Define communication protocols
- Set success criteria

### 2. Execution

- Distribute tasks
- Monitor progress
- Handle dependencies
- Manage blockers

### 3. Synthesis

- Collect results
- Combine outputs
- Resolve conflicts
- Validate outcomes

### 4. Shutdown

- Clean up resources
- Document results
- Archive conversations
- Prepare for next task

## Communication Patterns

### Broadcast Pattern

```
Leader
  ├── Agent 1
  ├── Agent 2
  └── Agent 3
```

Use for: Announcements, status updates

### Request-Response Pattern

```
Requester ──> Agent ──> Response
```

Use for: Task delegation, information gathering

### Publish-Subscribe Pattern

```
Publisher ──> Topic ──> Subscriber 1
                   └─> Subscriber 2
                   └─> Subscriber 3
```

Use for: Event notifications, status updates

## Common Mistakes

### ❌ Bad: Over-delegation

```
Complex Task
├── Subtask 1 (delegated)
├── Subtask 2 (delegated)
├── Subtask 3 (delegated)
├── Subtask 4 (delegated)
├── Subtask 5 (delegated)
└── ... (10+ subtasks)
```

Problems:

- Coordination overhead
- Context switching
- Integration complexity

### ✅ Good: Strategic delegation

```
Complex Task
├── Subtask 1 (delegated to specialist)
├── Subtask 2 (delegated to specialist)
└── Remaining work (handled by orchestrator)
```

Benefits:

- Focus on strengths
- Manageable complexity
- Clear integration points

### ❌ Bad: No communication protocol

```
Agent 1 ──> ? ──> Agent 2 ──> ? ──> Agent 3
```

Problems:

- Unclear expectations
- No progress tracking
- Integration issues

### ✅ Good: Clear protocol

```
Agent 1 ──[request]──> Agent 2 ──[response]──> Agent 3
         ──[progress]──>                    ──[result]──>
```

Benefits:

- Clear expectations
- Progress tracking
- Smooth integration

## Real-World Impact

**Before this skill:**

- Agents working in isolation
- Duplicate effort
- Integration issues
- No coordination strategy

**After this skill:**

- Coordinated agent teams
- Efficient parallel execution
- Clear communication
- Successful complex tasks

## Cross-References

- **`team-lead`** - For team leadership patterns
- **`parallel-execution`** - For parallel task execution
- **`task-coordination-strategies`** - For detailed coordination patterns

## References

- [Team Topologies](https://teamtopologies.com/) - Matthew Skelton
- [Agent Collaboration Patterns](https://example.com/agent-patterns)
- [Distributed Systems Patterns](https://martinfowler.com/articles/distributed-systems-patterns.html)

## Trinity gates (added 2026-12-23, override any conflicting upstream text)
- Exact-batch approval before publishing/sending; no auto-publish, no outbound without consent + suppression check.
- Spend cap USD 5/day prepaid-only; unknown cost is never zero; owner approves identity/bank/2FA, Stripe live, production GO.
- Social English-first (ES only MX/CO/US-Hispanic or direct Spanish clients); story-first, wow >=92, zero critical defects before launch; video paused until stills 100% wow.
- No spam, bought/fake engagement, mass unsolicited DMs/emails, or platform evasion. Technique only, never copy third-party IP/layouts.
- This skill is subordinate to Muse goals/memory/delegation and TRIAPP NEXUS single-authority; never start a competing system unasked.

## Routing and quality contract (2026-12-24)

- **Route here when:** the request matches agent-task-coordinator — key signals: agent, task, coordinator, coordinating, multiple, agents, complex, tasks, managing, teams.
- **Do not route here when:** a more specific skill owns the outcome, the request is outside this skill's stated scope, or required inputs/authorization are missing; escalate or hand off instead of improvising.
- **Execution order:** confirm objective, inputs, business lane and authorization → apply: Overview; When to Use; Core Patterns; Task Delegation → produce the deliverable → verify against the acceptance checks below before claiming completion.
- **Acceptance checks:** output directly addresses the stated objective; facts, prices, claims and identifiers are sourced or explicitly marked unverified; no invented proof, testimonials, revenue or capability; format fits the requested channel; failures and blockers are reported as verified / partial / blocked.
- **Trinity gates override:** exact-batch approval before publishing, consent + suppression before outbound, USD 5/day prepaid cap, story-first and independent quality scoring for creative, EN social unless a Spanish lane is specified, and owner-only identity/bank/Stripe-live/production-GO decisions. Personal, LEX and Atomé data never enter Trinity business workflows.
- **Evidence:** record inputs used, deliverable location, checks run and result; a skill file existing is not proof of competence or commercial outcome.
