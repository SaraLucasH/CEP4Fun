package com.cep4fun.flink.model;

/**
 * Raw signal about one inheriting contract, shared detector input for NTD003
 * (interface inheritance) and NTD004 (abstract contract inheritance).
 * "parent" is the role of the entry: "relation" (header, blockId = contract),
 * "required" (function NAME must be implemented) or "implemented".
 */
public class RawInheritanceEvent {
    public String timestamp;
    public String sessionId;
    public String blockId;
    public String name;
    public String parent;
    /** True on the last entry of a batch. */
    public Boolean last;

    public RawInheritanceEvent() {
    }
}
