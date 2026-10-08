// Restart-safe queue tick; configuration comes from the caller's environment.
import{processAnswerJobs}from'../backend/src/lib/ai/answer-jobs.js';import{closeDb}from'../backend/src/db/index.js';try{await processAnswerJobs();}finally{await closeDb();}
