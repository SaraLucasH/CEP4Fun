package com.cep4fun.flink.jobs.functions;

import com.cep4fun.flink.model.InputEvent;
import com.cep4fun.flink.model.RawInheritanceEvent;
import org.apache.flink.api.common.functions.OpenContext;
import org.apache.flink.api.common.state.MapState;
import org.apache.flink.api.common.state.MapStateDescriptor;
import org.apache.flink.api.common.state.ValueState;
import org.apache.flink.api.common.state.ValueStateDescriptor;
import org.apache.flink.api.common.typeinfo.Types;
import org.apache.flink.streaming.api.functions.KeyedProcessFunction;
import org.apache.flink.util.Collector;

/**
 * Checks that a contract implements every function its parents leave without body.
 *
 * The editor sends one batch per inheriting contract: a "relation" header with the
 * contract's block id, one "required" event per function to implement and one
 * "implemented" event per function with an implementation. The batch ends with
 * last=true, and only then is the contract judged.
 */
public class ProperInheritanceFunction extends KeyedProcessFunction<String, RawInheritanceEvent, InputEvent> {

    private final String outputTopic;

    private transient ValueState<String> contractBlock;
    private transient MapState<String, Boolean> required;
    private transient MapState<String, Boolean> implemented;

    public ProperInheritanceFunction(String outputTopic) {
        this.outputTopic = outputTopic;
    }

    @Override
    public void open(OpenContext openContext) {
        contractBlock = getRuntimeContext().getState(
                new ValueStateDescriptor<>("contract-block-" + outputTopic, Types.STRING));
        required = getRuntimeContext().getMapState(
                new MapStateDescriptor<>("required-" + outputTopic, Types.STRING, Types.BOOLEAN));
        implemented = getRuntimeContext().getMapState(
                new MapStateDescriptor<>("implemented-" + outputTopic, Types.STRING, Types.BOOLEAN));
    }

    @Override
    public void processElement(RawInheritanceEvent event, Context ctx, Collector<InputEvent> out) throws Exception {
        if ("relation".equals(event.parent)) {
            contractBlock.update(event.blockId);
            required.clear();
            implemented.clear();
        } else if ("required".equals(event.parent)) {
            required.put(event.name, true);
        } else if ("implemented".equals(event.parent)) {
            implemented.put(event.name, true);
        }

        if (event.last == null || !event.last || contractBlock.value() == null) {
            return;
        }

        StringBuilder missing = new StringBuilder();
        for (String name : required.keys()) {
            if (!implemented.contains(name)) {
                missing.append(missing.length() == 0 ? "" : ", ").append(name);
            }
        }

        InputEvent result = new InputEvent();
        result.timestamp = event.timestamp;
        result.topic = outputTopic;
        result.sessionId = ctx.getCurrentKey();
        result.blockId = contractBlock.value();
        result.param1 = missing.toString();
        result.error = missing.length() > 0;
        out.collect(result);

        contractBlock.clear();
        required.clear();
        implemented.clear();
    }
}
