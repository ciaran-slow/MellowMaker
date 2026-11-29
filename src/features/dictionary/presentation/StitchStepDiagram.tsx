import { View } from 'react-native';
import Svg, { Path, Text } from 'react-native-svg';

import {
  ARROW_STROKE_WIDTH,
  DIAGRAM_MAX_WIDTH,
  DIAGRAM_VIEWBOX,
  FABRIC_STROKE_WIDTH,
  HOOK_STROKE_WIDTH,
  LABEL_FONT_SIZE,
  LABEL_LEADER_WIDTH,
  STROKE_COLOR,
  YARN_CASING_WIDTH,
  YARN_CORE_WIDTH,
  YARN_SHADING_WIDTH,
  type DiagramElement,
  type ResolvedStepDiagram,
} from '@/features/dictionary/presentation/stitchDiagram';

type StitchStepDiagramProps = {
  readonly diagram: ResolvedStepDiagram;
  /** The step's zero-based position, which names the node for the screen suite. */
  readonly stepIndex: number;
};

/**
 * The still line diagram beneath one instruction sentence.
 *
 * It is **not** content: the sentence above it says everything the drawing
 * shows, so the whole subtree is hidden from VoiceOver and TalkBack rather than
 * given a label that would make a maker hear the same step twice. It carries no
 * `accessibilityRole="image"`, no timer, no state, no effect, no subscription
 * and no network call, and it renders in the same pass as the sentence — nothing
 * about the text waits on it.
 *
 * It is also a **pure function of its props**. Issue #46's animated variant
 * scheduled a dash-offset draw-on that never reached the native path in Expo Go,
 * so on the owner's phone it rendered a static drawing anyway while every Jest
 * suite reported motion. Nothing here is scheduled at all, so there is no
 * second behaviour for a device to disagree with.
 */
export function StitchStepDiagram({
  diagram,
  stepIndex,
}: StitchStepDiagramProps) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: '100%',
        maxWidth: DIAGRAM_MAX_WIDTH,
        aspectRatio: DIAGRAM_VIEWBOX.width / DIAGRAM_VIEWBOX.height,
      }}
      testID={`stitch-step-diagram-${stepIndex}`}
    >
      <Svg
        height="100%"
        viewBox={`0 0 ${DIAGRAM_VIEWBOX.width} ${DIAGRAM_VIEWBOX.height}`}
        width="100%"
      >
        {diagram.elements.map((element, index) =>
          renderElement(element, `${element.kind}-${index}`),
        )}
      </Svg>
    </View>
  );
}

function renderElement(element: DiagramElement, key: string) {
  switch (element.kind) {
    case 'fabric':
      return (
        <Path
          d={element.d}
          fill="none"
          key={key}
          stroke={STROKE_COLOR.fabric}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={FABRIC_STROKE_WIDTH}
        />
      );

    case 'hook':
      return (
        <Path
          d={element.d}
          fill="none"
          key={key}
          stroke={STROKE_COLOR.hook}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={HOOK_STROKE_WIDTH}
        />
      );

    // One authored centre-line painted three times: a wide `pinkStrong` casing,
    // a narrower `surface` knockout on the *identical* `d`, then the optional
    // shading. What the maker sees is two 2.91pt pink edges with a white
    // channel between them — the double-stranded ribbon the language asks for.
    // Round caps and joins on all three keep the knockout from over-running the
    // casing at an end.
    case 'yarn':
      return [
        <Path
          d={element.d}
          fill="none"
          key={`${key}-casing`}
          stroke={STROKE_COLOR.yarn}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={YARN_CASING_WIDTH}
        />,
        <Path
          d={element.d}
          fill="none"
          key={`${key}-core`}
          stroke={STROKE_COLOR.yarnCore}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={YARN_CORE_WIDTH}
        />,
        element.shading === undefined ? null : (
          // Painted last, so the knockout can never erase it.
          <Path
            d={element.shading}
            fill="none"
            key={`${key}-shading`}
            stroke={STROKE_COLOR.yarn}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={YARN_SHADING_WIDTH}
          />
        ),
      ];

    // An authored triangle rather than `marker-end`: marker support varies
    // across react-native-svg's platforms, and a closed path is plain data the
    // conformance walk can check.
    case 'arrow':
      return [
        <Path
          d={element.shaft}
          fill="none"
          key={`${key}-shaft`}
          stroke={STROKE_COLOR.arrow}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={ARROW_STROKE_WIDTH}
        />,
        <Path
          d={element.head}
          fill={STROKE_COLOR.arrow}
          key={`${key}-head`}
          stroke="none"
        />,
      ];

    case 'label':
      return [
        element.leader === undefined ? null : (
          <Path
            d={element.leader}
            fill="none"
            key={`${key}-leader`}
            stroke={STROKE_COLOR.label}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={LABEL_LEADER_WIDTH}
          />
        ),
        <Text
          fill={STROKE_COLOR.label}
          fontSize={LABEL_FONT_SIZE}
          fontWeight="700"
          key={`${key}-text`}
          textAnchor="middle"
          x={element.x}
          y={element.y}
        >
          {element.text}
        </Text>,
      ];
  }
}
